// ─── Planning d'une phrase entière (brief UI v1, § 4.3 et § 4.4.1) ─────────────
// Construit le `Planning` du moteur (événements, décompte, gain) à partir d'une phrase :
// départ à un temps donné, boucle déroulée sur la durée demandée, sons muets exclus de
// la synthèse mais conservés dans `Voix` (drapeau `muet`), réglages de volume intégrés.
//
// Horloge du planning : t = 0 au départ du worklet (chirp), la musique commence en `t0`.
// Boucle : les tours se suivent sans silence ; on déroule les événements jusqu'à `dureeS`
// (les réglages en cours de lecture sont appliqués aux événements déroulés).

import { ATTAQUE_S, gainPourCrete } from './dsp/synthese.ts'
import { partielsDeTimbre, profilTimbre } from './dsp/timbres.ts'
import type { EvenementAccord, Planning, Voix } from './dsp/types.ts'
import { DIAPASON_PAR_DEFAUT } from './dsp/types.ts'
import { nbSlots, tempsParMesure, type Phrase } from './phrase.ts'
import { ancreTonalite, appliquerPivots, RACCORD_HISTORIQUE, type Ancrage, type Liaison } from './pivots.ts'
import { clicsDecompte, dureeTempsS, realiserPhrase, segmentsDePhrase, sonsDeLEntree, type Realisation } from './realisation.ts'

/** Marge laissée au chirp d'alignement (50 ms) avant le premier clic ou la première note. */
export const MARGE_CHIRP_S = 0.3

export type OptionsPlanningPhrase = {
  sampleRate: number
  diapason?: number
  tempUser?: readonly number[]
  niveauDbfs?: number         // crête du mélange (défaut −12)
  departSlot?: number         // temps de départ (« ▶ part du slot sélectionné »)
  avecDecompte?: boolean      // seulement au premier départ
  dureeS?: number             // durée à dérouler (boucle) ; défaut : un tour
  latenceBoucleMs?: number
  t0Force?: number            // imposer l'instant de départ de la musique (changement de structure à chaud)
  tenuInfini?: boolean        // « Tenir l'accord » : l'entrée 0 sonne sans fin (un seul événement)
  ancrage?: Ancrage           // où se place chaque accord : 'tempere' (défaut), 'tonalite', 'pivot' (voir pivots.ts) ; chaque entrée peut avoir le sien
  liaison?: Liaison           // notes communes : 'attaquee' (défaut) ou 'liee' ; chaque entrée peut avoir la sienne
  sansGain?: boolean          // ne calcule pas le gain maître (usage « affichage » : dérives, sans audio)
}

export type PlanningPhrase = {
  planning: Planning
  t0: number                  // instant (s) où commence le slot `departSlot`
  departSlot: number
  noireS: number
  nbSlots: number
}

function voixDe(p: Phrase, indexEntree: number, real: Map<number, Realisation>, diapason: number, tempUser: readonly number[]): Voix[] {
  const e = p.entrees[indexEntree]
  // voix 0 = basse, voix 1 à 3 = « main droite » : un timbre par main
  return sonsDeLEntree(e, real.get(indexEntree)!, diapason, tempUser).map((s, j) => {
    const timbre = j === 0 ? p.timbreBasse : p.timbreMain
    return {
      midi: s.midi, cents: s.cents, freqHz: s.hz, role: s.role, muet: s.muet, volume: s.volume, timbre,
      partiels: partielsDeTimbre(s.hz, timbre).map(q => ({ ...q, amp: s.muet ? 0 : q.amp * s.volume })),
    }
  })
}

export function construirePlanningPhrase(p: Phrase, o: OptionsPlanningPhrase): PlanningPhrase {
  const diapason = o.diapason ?? DIAPASON_PAR_DEFAUT
  const tempUser = o.tempUser ?? []
  const noire = dureeTempsS(p)
  const n = nbSlots(p)
  const depart = Math.min(Math.max(0, Math.floor(o.departSlot ?? 0)), n - 1)
  const pm = tempsParMesure(p.mesure)
  const decompte = !!o.avecDecompte && !!p.decompte
  const t0 = o.t0Force ?? MARGE_CHIRP_S + (decompte ? pm * noire : 0)
  const real = realiserPhrase(p)
  const segments = segmentsDePhrase(p)
  const dureeS = o.dureeS ?? (n - depart) * noire + t0     // un seul tour par défaut

  // voix par entrée, calculées une fois
  const voixParEntree = new Map<number, Voix[]>()
  for (const s of segments) voixParEntree.set(s.index, voixDe(p, s.index, real, diapason, tempUser))

  // Une attaque lente (cordes : 120 ms) dure plus que celle d'origine (20 ms) : l'analyse écarte la zone qui suit
  // l'« attaque » déclarée, on la déclare donc plus tard d'autant (l'écart avec la rampe standard).
  const retardAttaque = (index: number): number =>
    Math.max(0, ...(voixParEntree.get(index) ?? []).filter(v => !v.muet).map(v => profilTimbre(v.timbre).attaqueS - ATTAQUE_S))

  const gainDe = (): number => {
    if (o.sansGain) return 0
    // gain maître : la crête du mélange (volumes compris) de l'entrée la plus forte vaut `niveauDbfs`
    let gain = Infinity
    for (const v of voixParEntree.values()) {
      const g = gainPourCrete(v.filter(x => !x.muet), o.niveauDbfs ?? -12)
      if (g > 0 && g < gain) gain = g
    }
    return (Number.isFinite(gain) ? gain : 0.1) * p.volume
  }

  if (o.tenuInfini) {
    const e0 = p.entrees[0]
    const unique: EvenementAccord = {
      tDebut: t0, tFin: o.dureeS ?? 3600, accordId: 'e0', accordage: e0.accordage, voix: voixParEntree.get(0)!,
      formule: 'tenu', attaques: [t0 + retardAttaque(0)], entree: 0,
    }
    return {
      planning: { sampleRate: o.sampleRate, latenceBoucleMs: o.latenceBoucleMs ?? 0, evenements: [unique], gain: gainDe(), clics: [] },
      t0, departSlot: 0, noireS: noire, nbSlots: n,
    }
  }

  // cible de l'ancrage « tonalité » : écart juste de la fondamentale par rapport à la tonique ; rien pour un accord tempéré
  const ancreDe = (index: number): { ancreTonalite?: number } => {
    const e = p.entrees[index], r = real.get(index)
    if (!e || !r || e.accordage === 'tempere') return {}
    const a = ancreTonalite(r.fondamentalePc - e.tonalite.tonique)
    return a ? { ancreTonalite: a } : {}
  }
  const evenements: EvenementAccord[] = []
  const heure = (beat: number): number => t0 + beat * noire
  for (let tour = 0; ; tour++) {
    const decalage = tour * n - depart                 // temps (noires) du slot 0 de ce tour, relatif au départ
    if (tour > 0 && !p.boucle) break
    if (heure(decalage) >= dureeS - 1e-9) break
    for (const s of segments) {
      let att = s.attaques.map(a => a)
      if (tour === 0) {
        att = att.filter(a => a >= depart)
        // le départ tombe dans une entrée déjà commencée : on attaque au slot de départ
        if (s.debut < depart && s.fin > depart) att = [depart, ...att]
      }
      if (!att.length) continue
      att.forEach((a, i) => {
        const finBeat = i + 1 < att.length ? att[i + 1] : s.fin
        const tDebut = heure(decalage + a), tFin = heure(decalage + finBeat)
        if (tDebut >= dureeS - 1e-9) return
        evenements.push({
          tDebut, tFin, accordId: `e${s.index}`, accordage: p.entrees[s.index].accordage,
          voix: voixParEntree.get(s.index)!, formule: s.formule, attaques: [tDebut + retardAttaque(s.index)], entree: s.index, ...ancreDe(s.index),
        })
      })
    }
  }
  evenements.sort((a, b) => a.tDebut - b.tDebut)
  const evenementsFinal = appliquerPivots(evenements, (i: number) => ({
    ancrage: p.entrees[i]?.ancrage ?? o.ancrage ?? RACCORD_HISTORIQUE.ancrage, liaison: p.entrees[i]?.liaison ?? o.liaison ?? RACCORD_HISTORIQUE.liaison,
  }))

  const gain = gainDe()

  const clics = decompte ? clicsDecompte(p).map(c => ({ t: heure(c.t), accent: c.accent })) : []
  return {
    planning: { sampleRate: o.sampleRate, latenceBoucleMs: o.latenceBoucleMs ?? 0, evenements: evenementsFinal, gain, clics },
    t0, departSlot: depart, noireS: noire, nbSlots: n,
  }
}

/** Temps musical (noires depuis le temps 0 de la phrase, tours cumulés) à l'instant t du planning. */
export function tempsMusical(pp: PlanningPhrase, t: number): number {
  return pp.departSlot + (t - pp.t0) / pp.noireS
}

/** Slot (0-based) et tour de boucle à l'instant t. */
export function slotEtTour(pp: PlanningPhrase, t: number): { slot: number; tour: number; fraction: number } {
  const m = tempsMusical(pp, t)
  const tour = Math.floor(m / pp.nbSlots)
  const dans = m - tour * pp.nbSlots
  return { slot: Math.floor(dans), tour, fraction: dans - Math.floor(dans) }
}

/**
 * Dérive de chaque accord par rapport à son accordage, en cents (référence TET-12 : un accord à +3 ¢ sonne 3 ¢
 * au-dessus de ses cents affichés). Un tour de phrase depuis le début ; 0 pour l'ancrage « tempérées ».
 */
export function derivesParEntree(p: Phrase, raccord: { ancrage: Ancrage; liaison: Liaison }, diapason: number, tempUser: readonly number[] = []): Map<number, number> {
  const { planning } = construirePlanningPhrase(p, { sampleRate: 8000, diapason, tempUser, ancrage: raccord.ancrage, liaison: raccord.liaison, sansGain: true })
  const m = new Map<number, number>()
  for (const e of planning.evenements) if (e.entree !== undefined && !m.has(e.entree)) m.set(e.entree, e.decalageCents ?? 0)
  return m
}
