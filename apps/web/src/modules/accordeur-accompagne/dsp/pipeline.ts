// ─── Pipeline d'analyse par trame + passe finale (spec §6.3 à §6.9) ───────────
// Version « enregistrement » : traite un micro déjà aligné sur le planning (t = 0 au
// chirp). Le même code tournera dans le Worker (S3) en lui passant les blocs au fil
// de l'eau ; ici on l'appelle sur un tampon complet, ce qui sert au script hors ligne.

import { fusionnerEstimations, genererCandidats, ecartOctave, SIGMA_MPM_DEFAUT_CENTS, type Estimation } from './fusion.ts'
import { fusionnerPartiels } from './fusionPartiels.ts'
import { ajusterF0, amplitudesPlaybackSeul, creerContexte, type ResultatModele } from './modeleConjoint.ts'
import { NiveauPlaybackAppris, choisirCandidatDegenere } from './presence.ts'
import { reechantillonner } from './reechantillonnage.ts'
import { segmenterTrames } from './segmentation.ts'
import { detecterSurResidu, mpm, PROFIL_ACCOMPAGNE } from './soustraction.ts'
import { DUREE_CLIC_S, voixSonnantes } from './synthese.ts'
import {
  DIAPASON_PAR_DEFAUT, hzVersMidi, midiVersHz,
  type Battement, type EvenementAccord, type NoteFinale, type Planning, type TrameAnalyse, type Voix,
} from './types.ts'

export const FS_MODELE = 16000
const FENETRE_MPM = 2048
const GARDE_ATTAQUE_S = 0.040        // §6.9 : à calibrer
const FENETRE_AMORCE_S = 0.080
const DEBUT_STABLE_S = 0.060
const FENETRE_MAX_S = 1.0
const SILENCE_FIN_S = 0.105
const GARDE_CLIC_S = DUREE_CLIC_S + 0.04   // décompte : le clic est large bande, on l'écarte comme une attaque

export type OptionsPipeline = {
  diapason?: number
  pasS?: number                 // pas de mise à jour (50 ms)
  depuisS?: number              // analyse partielle (débogage / banc) : début
  jusqueS?: number              // … et fin
  profil?: typeof PROFIL_ACCOMPAGNE
  fenetreMaxS?: number
  seuilF?: number
  sigmaMpmCents?: number
  gardeAttaqueS?: number        // temps ignoré après chaque attaque du playback (40 ms)
  amorceS?: number              // fenêtre du modèle pour amorcer / confirmer une note (80 ms)
  debutStableS?: number         // début de note ignoré avant la mesure fine (60 ms)
  silenceFinS?: number          // silence qui termine la note suivie (105 ms)
  confirmations?: number        // trames consécutives pour confirmer une attaque (2)
  fenetreMpm?: number           // échantillons de la piste rapide (2048) : plus court = note plus vite, hauteur grave moins sûre
  excesAccordDb?: number        // sensibilité aux notes jouées sur une voix de l'accord (dB d'excès de niveau d'un partiel) ; 0 / absent = désactivé
  surTrame?: (t: number, trame: TrameAnalyse) => void
}

export type SortiePipeline = { trames: TrameAnalyse[]; tempsCalculMs: number[] }

const evenementA = (p: Planning, t: number): EvenementAccord | null =>
  p.evenements.find(e => t >= e.tDebut && t < e.tFin) ?? null

/** Instant de la dernière attaque du playback avant t (latence déjà absorbée par l'alignement). */
function derniereAttaque(p: Planning, t: number): number {
  let a = -Infinity
  for (const e of p.evenements) for (const x of e.attaques) if (x <= t && x > a) a = x
  return a + p.latenceBoucleMs / 1000
}

/** Fin du dernier clic de décompte avant t (-Infinity s'il n'y en a pas). */
function dernierClic(p: Planning, t: number): number {
  let a = -Infinity
  for (const c of p.clics ?? []) if (c.t <= t && c.t > a) a = c.t
  return a + p.latenceBoucleMs / 1000
}

const centsDe = (f: number, ref: number) => 1200 * Math.log2(f / ref)

/**
 * Note jouée sur une voix de l'accord : la soustraction l'absorbe (même fréquence que le partiel du playback).
 * Reste un indice : le partiel est plus fort que d'habitude. `ecartsDb[j]` = excès de niveau (dB) du partiel
 * fusionné `partiels[j]` ; on cherche la fondamentale candidate dont la série d'harmoniques porte cet excès.
 * Exige un excès sur la fondamentale elle-même (sinon une octave plus basse serait aussi « expliquée ») et sur
 * au moins un autre harmonique. Retourne la fréquence retenue ou null.
 */
export function noteSurAccord(candidats: number[], partiels: { freqHz: number }[], ecartsDb: number[], seuilDb: number): number | null {
  const excesA = (f: number) => {
    let meilleur = NaN
    partiels.forEach((p, j) => { if (Math.abs(p.freqHz - f) <= Math.max(1.5, 0.012 * f) && Number.isFinite(ecartsDb[j]) && !(ecartsDb[j] <= meilleur)) meilleur = ecartsDb[j] })
    return meilleur
  }
  let choix: number | null = null, score = 0
  for (const f of candidats) {
    if (!(excesA(f) >= seuilDb)) continue
    let n = 0, somme = 0
    for (let k = 1; k * f < 3000; k++) {
      const e = excesA(k * f)
      if (e >= seuilDb) { n++; somme += e }
    }
    if (n >= 2 && somme > score) { score = somme; choix = f }
  }
  return choix
}

/** Accès au micro (déjà aligné sur le planning) : tampon complet hors ligne, fenêtre glissante dans le Worker. */
export type AccesMicro = {
  /** 2048 échantillons à fsMic à partir de t0 (tableau plus court si les données manquent). */
  trame: (t0: number, n?: number) => Float32Array
  /** Signal à 16 kHz entre t0 et t1. */
  tranche16: (t0: number, t1: number) => Float32Array
}

/**
 * Crée l'analyseur par trame. L'état (note en cours, niveaux appris) vit dans la
 * fermeture ; `etape(t)` produit la trame d'analyse à l'instant t. Le même code sert
 * au script hors ligne et au Worker (S3).
 */
export function creerAnalyseurFlux(fsMic: number, planning: Planning, acces: AccesMicro, o: OptionsPipeline = {}): (t: number) => TrameAnalyse {
  const profil = o.profil ?? PROFIL_ACCOMPAGNE
  const fenMax = o.fenetreMaxS ?? FENETRE_MAX_S
  const sigmaMpm = o.sigmaMpmCents ?? SIGMA_MPM_DEFAUT_CENTS
  const garde = o.gardeAttaqueS ?? GARDE_ATTAQUE_S
  const amorce = o.amorceS ?? FENETRE_AMORCE_S
  const debutStable = o.debutStableS ?? DEBUT_STABLE_S
  const silenceFin = o.silenceFinS ?? SILENCE_FIN_S
  const confirmations = Math.max(1, Math.round(o.confirmations ?? 2))
  let rangBrut = 0                  // trames brutes consécutives
  const fenMpm = o.fenetreMpm ?? FENETRE_MPM
  const appris = new NiveauPlaybackAppris()
  const excesDb = o.excesAccordDb ?? 0
  let actif: { onset: number; f0: number; sigma: number; vu: number } | null = null
  let evPrec: EvenementAccord | null = null
  let rmsPrec = 0
  let precedenteBrute = false       // présence brute à la trame précédente (confirmation d'attaque)
  const tranche16 = acces.tranche16

  return function etape(t: number): TrameAnalyse {
    const ev = evenementA(planning, t)
    const voix: Voix[] = ev ? voixSonnantes(ev) : []
    if (ev !== evPrec) { if (!evPrec || !ev || evPrec.accordId !== ev.accordId || evPrec.accordage !== ev.accordage) appris.oublier(); evPrec = ev }
    const tAtt = ev ? derniereAttaque(planning, t) : -Infinity
    const debutPropre = Math.max(tAtt + garde, dernierClic(planning, t) + GARDE_CLIC_S)

    // ── piste rapide : soustraction + MPM sur le résidu ──
    let f0Mpm: number | null = null, rmsResidu = 0
    const tMpm0 = t - fenMpm / fsMic
    if (tMpm0 >= debutPropre) {
      const trame = acces.trame(tMpm0, fenMpm)
      if (trame.length === fenMpm) {
        if (voix.length) {
          const d = detecterSurResidu(trame, fsMic, voix, profil)
          f0Mpm = d.f0Hz; rmsResidu = d.rmsResidu
        } else {
          const d = mpm(trame, fsMic, profil.clarityThreshold)
          let s = 0; for (let i = 0; i < trame.length; i++) s += trame[i] * trame[i]
          rmsResidu = Math.sqrt(s / trame.length)
          f0Mpm = rmsResidu >= profil.gateAbsolu ? d.f0Hz : null
        }
      }
    }
    // changement de note : MPM s'écarte nettement de la note en cours
    if (actif && f0Mpm && Math.abs(centsDe(f0Mpm, actif.f0)) > 40) {
      // MPM s'écarte de la note en cours : nouvelle note, ou résidu trompeur (multiple) ?
      // Le modèle court tranche : si l'ancienne note sonne encore, MPM est ignoré.
      const ws = Math.max(t - amorce, debutPropre)
      let encore = false
      if (t - ws >= 0.06) {
        const ys = tranche16(ws, t)
        const rs = ajusterF0(creerContexte(ys, FS_MODELE, fusionnerPartiels(voix, ys.length / FS_MODELE, 6000)), [actif.f0], { demiLargeurCents: 4 })
        encore = rs.presence && !rs.degenere
      }
      if (encore) f0Mpm = null; else actif = null
    }
    const attaqueLarge = rmsPrec > 0 && rmsResidu / rmsPrec > 2.5
    if (attaqueLarge && actif && f0Mpm) actif = null
    rmsPrec = rmsResidu

    // ── piste précise : modèle conjoint sur fenêtre croissante ──
    const wDebut: number = actif ? Math.max(actif.onset + debutStable, t - fenMax, debutPropre) : Math.max(t - amorce, debutPropre)
    let res: ResultatModele | null = null
    let cands0: number[] = []
    let ctxPresence: ReturnType<typeof creerContexte> | null = null
    if (t - wDebut >= 0.06) {
      const y = tranche16(wDebut, t)
      const T = y.length / FS_MODELE
      const pb = fusionnerPartiels(voix, T, 6000)
      const ctx = creerContexte(y, FS_MODELE, pb, o.seuilF ? { seuilF: o.seuilF } : {})
      ctxPresence = ctx
      let cands: number[]
      cands0 = []
      let demi = 60
      if (actif) {
        cands = [actif.f0]
        if (f0Mpm) cands.push(f0Mpm)
        demi = Math.max(2, Math.min(60, 4 * (Number.isFinite(actif.sigma) ? actif.sigma : 20) + 1))
      } else cands = genererCandidats(voix, f0Mpm, null)
      cands0 = cands
      res = ajusterF0(ctx, cands, { demiLargeurCents: demi })
    }

    // ── présence : toujours sur une fenêtre COURTE et récente. La fenêtre longue de
    //    l'affinage contient encore la note qui vient de finir et resterait « présente ». ──
    let resPres: ResultatModele | null = res
    if (actif && res) {
      const ws = Math.max(t - amorce, debutPropre)
      resPres = null
      if (t - ws >= 0.06) {
        const ys = tranche16(ws, t)
        const ctxS = creerContexte(ys, FS_MODELE, fusionnerPartiels(voix, ys.length / FS_MODELE, 6000), o.seuilF ? { seuilF: o.seuilF } : {})
        ctxPresence = ctxS
        resPres = ajusterF0(ctxS, [actif.f0], { demiLargeurCents: 4 })
      }
    }
    let presenceModele = !!resPres?.presence
    let degenereF0: number | null = null
    if (resPres && !presenceModele && resPres.degenere && ctxPresence && ctxPresence.P > 0) {
      // cas dégénéré : le niveau appris pendant les silences décide (§6.6)
      const pbRef = fusionnerPartiels(voix, 0.1, 6000)
      const cr = creerContexte(tranche16(Math.max(wDebut, t - 0.1), t), FS_MODELE, pbRef)
      const fr = pbRef.map(p => p.freqHz), am = amplitudesPlaybackSeul(cr)
      presenceModele = appris.present(fr, am)
      if (presenceModele) {
        // Les candidats sont indiscernables pour le modèle : on retient celui dont les
        // harmoniques tombent sur les partiels qui dépassent le plus le niveau appris.
        const choix = choisirCandidatDegenere(cands0, fr, appris.ecartsDb(fr, am))
        if (choix) degenereF0 = choix
      }
    }
    // Une attaque doit être confirmée sur deux trames consécutives : sur enregistrement réel,
    // des trames isolées apparaissent (variations de niveau du haut-parleur) sans élève.
    // MPM sur résidu seul peut voir la fondamentale virtuelle de l'accord (ex. 65,7 Hz pour Do-Sol-Do-Mi) à
    // cause d'une soustraction imparfaite. Une détection MPM SOUS la voix la plus grave de l'accord (< 0,75×)
    // n'est donc retenue que si le modèle la confirme. Ailleurs MPM décide seul : exiger partout la confirmation
    // du modèle écartait de vraies notes (prises MacBook : identification 100 % → 44-68 %).
    const modeleJuge = !!resPres && !resPres.degenere
    const fMinVoix = voix.length ? Math.min(...voix.map(v => v.freqHz)) : Infinity
    if (f0Mpm !== null && modeleJuge && !presenceModele && f0Mpm < 0.75 * fMinVoix) f0Mpm = null
    // Note jouée sur une voix de l'accord : ni la piste rapide (soustraite) ni le modèle (dégénéré / peu sensible) ne la
    // voient, mais le niveau d'un partiel du playback dépasse son niveau habituel (relatif aux autres partiels).
    let excesF0: number | null = null
    let relatifs: { freqs: number[]; q: number[]; pb: ReturnType<typeof fusionnerPartiels> } | null = null
    const t0Rel = Math.max(t - 0.1, debutPropre)
    if (excesDb > 0 && voix.length && t - t0Rel >= 0.0999) {
      const pbRel = fusionnerPartiels(voix, 0.1, 6000)
      const amps = amplitudesPlaybackSeul(creerContexte(tranche16(t0Rel, t), FS_MODELE, pbRel))
      const q = amps.map((a, j) => (pbRel[j].ampTot > 0 ? a / pbRel[j].ampTot : 0))
      const tri = q.filter(x => x > 0).sort((a, b) => a - b)
      const med = tri.length ? tri[Math.floor(tri.length / 2)] : 0
      if (med > 0) relatifs = { freqs: pbRel.map(p => p.freqHz), q: q.map(x => x / med), pb: pbRel }
    }
    if (relatifs && !presenceModele && f0Mpm === null) {
      // Pas de niveau « appris » ici : un élève qui joue sur l'accord est justement non détecté, on apprendrait sa propre note.
      // La référence est la médiane des partiels (la forme du spectre du playback est connue) ; l'écart peut être dans les deux sens
      // (l'élève peut s'opposer en phase au partiel).
      const ecarts = relatifs.q.map(x => (x > 0 ? Math.abs(20 * Math.log10(x)) : NaN))
      const cands: number[] = []
      for (const v of voix) for (const m of [1, 2, 4]) { const f = v.freqHz * m; if (!cands.some(c => Math.abs(c - f) < 1)) cands.push(f) }
      excesF0 = noteSurAccord(cands, relatifs.pb, ecarts, excesDb)
    }
    const brute = presenceModele || f0Mpm !== null || excesF0 !== null
    rangBrut = brute ? rangBrut + 1 : 0
    const presence = brute && (actif !== null || rangBrut >= confirmations)
    precedenteBrute = brute
    if (!brute && voix.length && t - Math.max(t - 0.1, debutPropre) >= 0.1) {
      const pbRef = fusionnerPartiels(voix, 0.1, 6000)
      const cr = creerContexte(tranche16(t - 0.1, t), FS_MODELE, pbRef)
      appris.apprendre(pbRef.map(p => p.freqHz), amplitudesPlaybackSeul(cr))
    }

    // ── fusion des deux pistes ──
    const estMpm: Estimation | null = f0Mpm ? { f0Hz: f0Mpm, sigmaCents: sigmaMpm } : null
    const estMod: Estimation | null = res?.f0Hz && presenceModele && !res.degenere && Number.isFinite(res.sigmaCents) ? { f0Hz: res.f0Hz, sigmaCents: Math.max(res.sigmaCents, 0.02) } : null
    let fus = fusionnerEstimations(estMpm, estMod)
    if (estMpm && estMod && ecartOctave(estMod.f0Hz, estMpm.f0Hz)) fus = { ...estMod, source: 'modele' }
    let f0Hz: number | null = fus?.f0Hz ?? null
    let sigmaCents = fus?.sigmaCents ?? Infinity
    if (!f0Hz && excesF0) { f0Hz = excesF0; sigmaCents = Infinity }    // note sur l'accord : hauteur = la voix (« juste à ±σ »)
    if (!f0Hz && presenceModele && (degenereF0 ?? res?.f0Hz)) { f0Hz = degenereF0 ?? res!.f0Hz; sigmaCents = Infinity }   // dégénéré : « juste à ±σ »

    const trame: TrameAnalyse = {
      t, f0Hz: presence ? f0Hz : null, sigmaCents, source: fus?.source ?? 'modele',
      candidats: res ? res.scores.map(s => s.f0Hz) : [], presence, rmsResidu,
      battements: res?.battements ?? [],
      mpmHz: f0Mpm, modeleHz: estMod?.f0Hz ?? null, statF: resPres?.statF, gainRel: resPres?.gainRel,
    }

    // ── suivi de la note en cours ──
    if (presence && f0Hz) {
      if (!actif) actif = { onset: Math.max(wDebut, t - amorce), f0: f0Hz, sigma: sigmaCents, vu: t }
      else { actif.f0 = f0Hz; actif.sigma = sigmaCents; actif.vu = t }
    } else if (actif && t - actif.vu >= silenceFin) actif = null
    return trame
  }
}

export function analyserEnregistrement(micro: Float32Array, fsMic: number, planning: Planning, o: OptionsPipeline = {}): SortiePipeline {
  const pas = o.pasS ?? 0.05
  const micro16 = reechantillonner(micro, fsMic, FS_MODELE)
  const duree = micro.length / fsMic
  const acces: AccesMicro = {
    trame: (t0, n = FENETRE_MPM) => { const i0 = Math.round(t0 * fsMic); return micro.subarray(i0, i0 + n) },
    tranche16: (t0, t1) => micro16.subarray(Math.max(0, Math.round(t0 * FS_MODELE)), Math.min(micro16.length, Math.round(t1 * FS_MODELE))),
  }
  const etape = creerAnalyseurFlux(fsMic, planning, acces, o)
  const trames: TrameAnalyse[] = []
  const temps: number[] = []
  for (let t = Math.max((o.fenetreMpm ?? FENETRE_MPM) / fsMic + 0.02, o.depuisS ?? 0); t <= Math.min(duree, o.jusqueS ?? duree); t += pas) {
    const c0 = performance.now()
    const trame = etape(t)
    trames.push(trame)
    o.surTrame?.(t, trame)
    temps.push(performance.now() - c0)
  }
  return { trames, tempsCalculMs: temps }
}

// ─── Passe finale (non causale), §6.8 ────────────────────────────────────────
export type OptionsFinale = { diapason?: number; profil?: typeof PROFIL_ACCOMPAGNE; gardeAttaqueS?: number; debutStableS?: number }

/** Instants strictement intérieurs à ]a, b[ où l'entrée de phrase change (changements d'accord). */
export function changementsDAccord(planning: Planning, a: number, b: number, marge = 0.03): number[] {
  const evs = planning.evenements
  const out: number[] = []
  for (let i = 1; i < evs.length; i++) {
    const e0 = evs[i - 1], e1 = evs[i]
    if (e0.entree === undefined || e1.entree === undefined || e0.entree === e1.entree) continue
    if (e1.tDebut > a + marge && e1.tDebut < b - marge) out.push(e1.tDebut)
  }
  return out
}

type Segment = { debutMs: number; finMs: number; midiCible: number; frames: { tMs: number; hz: number }[] }

export function passeFinale(micro: Float32Array, fsMic: number, planning: Planning, trames: TrameAnalyse[], o: OptionsFinale = {}): NoteFinale[] {
  const diapason = o.diapason ?? DIAPASON_PAR_DEFAUT
  const segs = segmenterTrames(trames, diapason, o.profil ?? PROFIL_ACCOMPAGNE) as unknown as Segment[]
  const micro16 = reechantillonner(micro, fsMic, FS_MODELE)
  const notes: NoteFinale[] = []

  /** Une note (ou un morceau de note) sur [tOn, tOff], avec ses propres valeurs et sa propre référence. */
  const noteSurMorceau = (tOn: number, tOff: number, frames: { tMs: number; hz: number }[], coupeAvant: boolean, coupeApres: boolean): void => {
    if (!frames.length) return
    const milieu = 0.5 * (tOn + tOff)
    const ev = evenementA(planning, milieu)
    const voix = ev ? voixSonnantes(ev) : []
    const base = { entree: ev?.entree, ...(coupeAvant ? { coupeAvant: true } : {}), ...(coupeApres ? { coupeApres: true } : {}) }
    const a = Math.max(tOn + (o.debutStableS ?? DEBUT_STABLE_S), ev ? derniereAttaque(planning, milieu) + (o.gardeAttaqueS ?? GARDE_ATTAQUE_S) : -Infinity)
    const b = Math.min(tOff - 0.03, ev ? ev.tFin - 0.06 : Infinity)
    const hzs = frames.map(f => f.hz).sort((x, y) => x - y)
    const medHz = hzs[Math.floor(hzs.length / 2)]
    const midi = Math.round(hzVersMidi(medHz, diapason))
    if (b - a < 0.06) {
      notes.push({ tOn, tOff, midi, f0Hz: medHz, centsTempere: centsDe(medHz, midiVersHz(midi, diapason)), sigmaCents: Infinity, sigmaIntraCents: 0, poids: 0, battements: [], ...base })
      return
    }
    const y = micro16.subarray(Math.round(a * FS_MODELE), Math.round(b * FS_MODELE))
    const T = y.length / FS_MODELE
    const ctx = creerContexte(y, FS_MODELE, fusionnerPartiels(voix, T, 6000))
    const res = ajusterF0(ctx, [medHz, ...genererCandidats(voix, null, null).filter(f => Math.abs(centsDe(f, medHz)) < 40)], { demiLargeurCents: 12 })
    const f0 = res.f0Hz ?? medHz
    // variabilité intra-note : fenêtres glissantes de 160 ms (comme calculerEcarts)
    const ests: number[] = []
    for (let w0 = a; w0 + 0.16 <= b + 1e-9; w0 += 0.08) {
      const yw = micro16.subarray(Math.round(w0 * FS_MODELE), Math.round((w0 + 0.16) * FS_MODELE))
      const cw = creerContexte(yw, FS_MODELE, fusionnerPartiels(voix, 0.16, 6000))
      const rw = ajusterF0(cw, [f0], { demiLargeurCents: 10 })
      if (rw.f0Hz && !rw.degenere) ests.push(centsDe(rw.f0Hz, f0))
    }
    const mu = ests.reduce((x, y2) => x + y2, 0) / Math.max(ests.length, 1)
    const sigmaIntra = ests.length > 1 ? Math.sqrt(ests.reduce((x, y2) => x + (y2 - mu) ** 2, 0) / (ests.length - 1)) : 0
    const sigma = res.sigmaCents
    notes.push({
      tOn, tOff, midi: Math.round(hzVersMidi(f0, diapason)), f0Hz: f0,
      centsTempere: centsDe(f0, midiVersHz(Math.round(hzVersMidi(f0, diapason)), diapason)),
      sigmaCents: sigma, sigmaIntraCents: sigmaIntra,
      poids: Number.isFinite(sigma) && sigma > 0 ? 1 / (sigma * sigma) : 0,
      battements: res.battements as Battement[], ...base,
    })
  }

  for (const s of segs) {
    const tOn = s.debutMs / 1000, tOff = s.finMs / 1000
    // Une note tenue à travers un changement d'accord devient deux morceaux, chacun avec ses
    // valeurs et sa référence : la même note doit se réajuster (§ 4.4.4).
    const bornes = [tOn, ...changementsDAccord(planning, tOn, tOff), tOff]
    for (let i = 0; i + 1 < bornes.length; i++) {
      const x0 = bornes[i], x1 = bornes[i + 1]
      const fr = bornes.length === 2 ? s.frames : s.frames.filter(f => f.tMs / 1000 >= x0 - 1e-9 && f.tMs / 1000 < x1 - 1e-9)
      noteSurMorceau(x0, x1, fr, i > 0, i + 2 < bornes.length)
    }
  }
  return notes
}
