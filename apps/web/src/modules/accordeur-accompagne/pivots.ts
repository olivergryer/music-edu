// ─── Raccord entre deux accords : où se place l'accord, comment passent les notes communes ──
// Logique pure. Deux choix indépendants, chacun réglable globalement puis accord par accord.
//
// 1. ANCRAGE — où se place chaque accord. L'intérieur de l'accord reste réglé par l'« Accordage » de
//    l'entrée (cents des rôles) ; l'ancrage le décale EN BLOC d'un nombre de cents (référence TET-12) :
//      'tempere'  décalage nul : la fondamentale est tempérée.
//      'tonalite' décalage = écart juste (5-limite) de la fondamentale par rapport à la tonique de l'entrée
//                 (le La de vi en do : 5:3, −15,6 ¢). Ne dépend pas du chemin, ne dérive jamais.
//      'pivot'    décalage qui conserve la hauteur de la note commune (moyenne s'il y en a plusieurs, 0 s'il
//                 n'y en a pas) : intervalles purs, tonique qui dérive de proche en proche. La dérive est
//                 remise à zéro au retour au début de la phrase (boucle).
// 2. LIAISON — ce que deviennent les notes communes (même voix, même note MIDI) au changement d'accord :
//      'liee'     pas de ré-attaque ; la hauteur glisse en 60 ms vers sa cible (liée seulement si elle ne change pas).
//      'attaquee' toutes les voix sont ré-attaquées à leur nouvelle hauteur.
//
// Appliqué après coup à la suite des événements du planning : `entree` distingue les accords, `tFin = tDebut`
// suivant les relie, les ré-attaques d'une même entrée (formule) gardent le décalage de leur accord.

import { JUST_RATIOS_CENTS } from '../../accordeurUtils.js'
import { ampPartiel, phasePartiel } from './dsp/synthese.ts'
import type { EvenementAccord, Partiel, Voix } from './dsp/types.ts'

export type Ancrage = 'tempere' | 'tonalite' | 'pivot'
export type Liaison = 'liee' | 'attaquee'
export const ANCRAGES: readonly Ancrage[] = ['tempere', 'tonalite', 'pivot']
export const LIAISONS: readonly Liaison[] = ['liee', 'attaquee']
export interface Raccord { ancrage: Ancrage; liaison: Liaison }
/** Valeurs de départ de la page. */
export const RACCORD_DEFAUT: Raccord = { ancrage: 'pivot', liaison: 'liee' }
/** Comportement historique (et défaut des fonctions de planning) : accordage absolu, voix ré-attaquées. */
export const RACCORD_HISTORIQUE: Raccord = { ancrage: 'tempere', liaison: 'attaquee' }
export const GLISSE_PIVOT_S = 0.06

/** Anciennes valeurs d'un seul réglage (`role` / `glisse` / `pivot`) → les deux réglages actuels. */
export function raccordDepuisAncienMode(m: unknown): Raccord | null {
  if (m === 'role') return { ancrage: 'tempere', liaison: 'attaquee' }
  if (m === 'glisse') return { ancrage: 'tempere', liaison: 'liee' }
  if (m === 'pivot') return { ancrage: 'pivot', liaison: 'liee' }
  return null
}

/** Écart (¢ par rapport au tempéré) de la fondamentale, `intervalle` demi-tons au-dessus de la tonique, en intonation juste 5-limite. */
export function ancreTonalite(intervalle: number): number {
  const i = ((intervalle % 12) + 12) % 12
  return parseFloat(((JUST_RATIOS_CENTS as number[])[i] - 100 * i).toFixed(2))
}

const DEUX_PI = 2 * Math.PI

/** Voix décalée de `cents` (accord entier : la structure des partiels est conservée). */
export function decalerVoix(v: Voix, cents: number): Voix {
  if (!cents) return v
  const f = Math.pow(2, cents / 1200)
  return { ...v, cents: v.cents + cents, freqHz: v.freqHz * f, partiels: v.partiels.map(p => ({ ...p, freqHz: p.freqHz * f })) }
}

function sonnante(v: Voix | undefined): v is Voix { return !!v && !v.muet }

/** Indices des voix qui gardent la même note d'un événement à l'autre. */
export function voixCommunes(a: Pick<EvenementAccord, 'voix'>, b: Pick<EvenementAccord, 'voix'>): number[] {
  const r: number[] = []
  for (let j = 0; j < Math.min(a.voix.length, b.voix.length); j++) {
    if (sonnante(a.voix[j]) && sonnante(b.voix[j]) && a.voix[j].midi === b.voix[j].midi) r.push(j)
  }
  return r
}

/** Partiels de `b` repartant de l'état exact de `a` à la fin de son événement : phase, fréquence et amplitude continues. */
function partielsLies(a: EvenementAccord, va: Voix, vb: Voix): Partiel[] {
  const tau = a.tFin - a.tDebut
  return vb.partiels.map((p, i) => {
    const q = va.partiels[i]
    if (!q) return p
    return { ...p, phase0: phasePartiel(q, tau, a.glissS) % DEUX_PI, freqDe: q.freqHz, ampDe: ampPartiel(q, tau, a.glissS) }
  })
}

/** Raccord ENTRANT dans l'entrée `entree` : un raccord unique ou une fonction (réglage par accord). */
export type Raccords = Raccord | ((entree: number) => Raccord)

export function appliquerPivots(evenements: readonly EvenementAccord[], raccords: Raccords): EvenementAccord[] {
  const raccordDe = typeof raccords === 'function' ? raccords : () => raccords
  // Les tours de boucle et les ré-attaques d'un même accord produisent des voix identiques : on partage les tableaux
  // (un clone structuré vers le worklet et le Worker les copie une seule fois, et la mémoire reste petite).
  const decalees = new Map<Voix[], Map<number, Voix[]>>()
  const decaler = (voix: Voix[], d: number): Voix[] => {
    let m = decalees.get(voix); if (!m) { m = new Map(); decalees.set(voix, m) }
    let r = m.get(d); if (!r) { r = voix.map(v => decalerVoix(v, d)); m.set(d, r) }
    return r
  }
  const liees = new Map<string, Voix[]>()
  const idDe = new Map<object, number>()
  const id = (o: object): number => { let k = idDe.get(o); if (k === undefined) { k = idDe.size; idDe.set(o, k) } return k }
  const sortie: EvenementAccord[] = []
  let decalage = 0
  for (let i = 0; i < evenements.length; i++) {
    const brut = evenements[i]
    const a = sortie[i - 1]
    const nouvelAccord = !!a && a.entree !== undefined && brut.entree !== undefined && a.entree !== brut.entree
    if (!a || !nouvelAccord) {
      // premier événement, ou ré-attaque du même accord : l'accord garde son décalage courant
      sortie.push(decalage ? { ...brut, voix: decaler(brut.voix, decalage), decalageCents: decalage } : brut)
      continue
    }
    const { ancrage, liaison } = raccordDe(brut.entree!)
    const boucle = brut.entree! < a.entree!                 // retour au début de la phrase : la dérive du pivot repart de zéro
    const jointifs = Math.abs(a.tFin - brut.tDebut) < 1e-6
    const communes = jointifs ? voixCommunes(a, brut) : []
    if (ancrage === 'tempere') decalage = 0
    else if (ancrage === 'tonalite') decalage = brut.ancreTonalite ?? 0
    else decalage = boucle || !communes.length ? 0
      : communes.reduce((s, j) => s + 1200 * Math.log2(a.voix[j].freqHz / brut.voix[j].freqHz), 0) / communes.length
    const voix = decalage ? decaler(brut.voix, decalage) : brut.voix
    const marque = decalage ? { decalageCents: decalage } : {}
    if (liaison === 'attaquee' || !communes.length) { sortie.push(decalage ? { ...brut, voix, ...marque } : brut); continue }
    // même paire d'accords, même durée du premier : mêmes voix liées (un tour de boucle après l'autre)
    const cleLien = `${id(a.voix)}|${id(voix)}|${(a.tFin - a.tDebut).toFixed(6)}|${a.glissS ?? 0}|${communes.join(',')}`
    let lies = liees.get(cleLien)
    if (!lies) { lies = voix.map((v, j) => (communes.includes(j) ? { ...v, lieAvant: true, partiels: partielsLies(a, a.voix[j], v) } : v)); liees.set(cleLien, lies) }
    const cleFin = `fin|${id(a.voix)}|${communes.join(',')}`
    let finLiee = liees.get(cleFin)
    if (!finLiee) { finLiee = a.voix.map((v, j) => (communes.includes(j) ? { ...v, lieApres: true } : v)); liees.set(cleFin, finLiee) }
    sortie[i - 1] = { ...a, voix: finLiee }
    sortie.push({ ...brut, voix: lies, glissS: GLISSE_PIVOT_S, ...marque })
  }
  return sortie
}

/** Dérive (¢) de l'accord qui sonne à l'instant t du planning ; 0 hors mode « pivot ». */
export function decalageCentsAu(evenements: readonly Pick<EvenementAccord, 'tDebut' | 'tFin' | 'decalageCents'>[], t: number): number {
  let d = 0
  for (const e of evenements) {
    if (e.tDebut > t) break
    if (t < e.tFin) { d = e.decalageCents ?? 0 }
  }
  return d
}

// ─── Libellés (réglages de la page et écran Accord) ──────────────────────────────
export const LIBELLE_ANCRAGE: Record<Ancrage, string> = { tempere: 'Fondamentales tempérées', tonalite: 'Selon la tonalité', pivot: 'Pivot' }
export const AIDE_ANCRAGE: Record<Ancrage, string> = {
  tempere: 'Chaque accord est accordé dans l’absolu : sa fondamentale est tempérée (0 ¢), ses autres sons suivent l’« Accordage » de l’accord. Aucune dérive.',
  tonalite: 'La fondamentale de chaque accord prend sa place juste (5-limite) par rapport à la tonique : le La de vi en do tombe à −15,6 ¢ (5:3 de Do). L’accord reste pur autour d’elle. Aucune dérive, quel que soit le chemin.',
  pivot: 'Une note gardée d’un accord à l’autre garde exactement sa hauteur et le nouvel accord s’accorde sur elle : intervalles purs, mais la tonique dérive de proche en proche (remise à zéro au début de la phrase). Sans note commune : accordage absolu.',
}
export const LIBELLE_LIAISON: Record<Liaison, string> = { liee: 'Liées et glissées', attaquee: 'Ré-attaquées' }
export const AIDE_LIAISON: Record<Liaison, string> = {
  liee: 'Une note gardée d’un accord à l’autre n’est pas ré-attaquée ; si sa hauteur change, elle glisse en 60 ms.',
  attaquee: 'Toutes les voix sont frappées de nouveau à chaque accord, au bon accordage.',
}
