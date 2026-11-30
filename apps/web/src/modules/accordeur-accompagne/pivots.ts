// ─── Notes communes entre deux accords : liaison, glissement, pivot ────────────
// Logique pure. À un changement d'accord, une voix qui garde la même note (même voix, même hauteur
// MIDI) change pourtant de fréquence quand son rôle change (tierce −13,7 ¢ → quinte +2 ¢ …) et
// elle est ré-attaquée : sous la note tenue par l'élève, l'accompagnement saute. Trois comportements :
//
//   'role'   (défaut, historique) la voix prend l'accordage de son nouveau rôle et est ré-attaquée.
//   'glisse' la note commune est LIÉE (pas de ré-attaque) et sa fréquence glisse en 60 ms vers la
//            valeur du nouveau rôle. La cible reste absolue : pas de dérive.
//   'pivot'  la note commune garde exactement sa hauteur ; le NOUVEL ACCORD se décale en bloc pour s'y
//            accorder (intonation juste des ensembles : intervalles purs, tonique qui dérive). Avec
//            plusieurs notes communes de décalages différents, le décalage est leur moyenne et le
//            reste est glissé. La dérive est remise à zéro au retour au début de la phrase (boucle).
//
// Le passage est appliqué après coup sur la suite des événements du planning : `entree` distingue les
// accords, `tFin = tDebut` suivant les relie, les ré-attaques d'une même entrée (formule) ne bougent pas.

import { ampPartiel, phasePartiel } from './dsp/synthese.ts'
import type { EvenementAccord, Partiel, Voix } from './dsp/types.ts'

export type ModePivot = 'role' | 'glisse' | 'pivot'
export const MODES_PIVOT: readonly ModePivot[] = ['role', 'glisse', 'pivot']
export const GLISSE_PIVOT_S = 0.06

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

export function appliquerPivots(evenements: readonly EvenementAccord[], mode: ModePivot): EvenementAccord[] {
  if (mode === 'role') return evenements.slice()
  const sortie: EvenementAccord[] = []
  let decalage = 0
  for (let i = 0; i < evenements.length; i++) {
    const brut = evenements[i]
    const a = sortie[i - 1]
    const nouvelAccord = !!a && a.entree !== undefined && brut.entree !== undefined && a.entree !== brut.entree
    if (!a || !nouvelAccord) {
      // premier événement, ou ré-attaque du même accord : l'accord garde son décalage courant
      sortie.push(decalage ? { ...brut, voix: brut.voix.map(v => decalerVoix(v, decalage)), decalageCents: decalage } : brut)
      continue
    }
    const boucle = brut.entree! < a.entree!                 // retour au début de la phrase : la dérive repart de zéro
    const jointifs = Math.abs(a.tFin - brut.tDebut) < 1e-6
    const communes = jointifs ? voixCommunes(a, brut) : []
    decalage = 0
    if (mode === 'pivot' && !boucle && communes.length) {
      decalage = communes.reduce((s, j) => s + 1200 * Math.log2(a.voix[j].freqHz / brut.voix[j].freqHz), 0) / communes.length
    }
    const voix = brut.voix.map(v => decalerVoix(v, decalage))
    if (!communes.length) { sortie.push(decalage ? { ...brut, voix, decalageCents: decalage } : brut); continue }
    const lies = voix.map((v, j) => (communes.includes(j) ? { ...v, lieAvant: true, partiels: partielsLies(a, a.voix[j], v) } : v))
    sortie[i - 1] = { ...a, voix: a.voix.map((v, j) => (communes.includes(j) ? { ...v, lieApres: true } : v)) }
    sortie.push({ ...brut, voix: lies, glissS: GLISSE_PIVOT_S, ...(decalage ? { decalageCents: decalage } : {}) })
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
