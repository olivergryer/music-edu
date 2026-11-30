// ─── Conduite de voix de l'accompagnement ─────────────────────────────────────
// Logique pure. Le module Harmonie réalise chaque accord isolément (position serrée, sans
// conduite de voix : voir `harmonie/dispositions.ts`). Pour l'accompagnement d'une phrase on
// veut l'inverse : des voix qui bougent peu. On choisit la disposition de TOUS les accords d'un
// coup (programmation dynamique) en minimisant un coût de mouvement.
//
// Ce qui est imposé : les classes de hauteur de chaque accord (doublure comprise) et la basse
// (renversement), telles que `realiserEntree` les donne. Ce qui est libre : quelle voix prend
// quelle classe de hauteur et dans quelle octave, dans les tessitures du quatuor.
//
// Coût (à minimiser) : mouvement de chaque voix (note tenue 0, demi-ton ≈ ton, tierce moyenne,
// quarte et plus fort), quintes et octaves parallèles, espacements trop larges, et, pour le
// dernier accord, la tonique au soprano lorsqu'une dominante la précède (cadence parfaite).

import { TESSITURES } from '../harmonie/dispositions.ts'

/** [basse, ténor, alto, soprano] en MIDI. */
export type Hauteurs = [number, number, number, number]

export interface AccordACabler {
  /** Classe de hauteur de la basse (0–11). */
  basse: number
  /** Les trois classes de hauteur des voix supérieures (doublure comprise), sans ordre. */
  superieures: [number, number, number]
  /** Disposition « neutre » (celle de `realiserEntree`) : sert de repère au premier accord et de repli. */
  reference: Hauteurs
  /** Classe de hauteur imposée au soprano (cadence parfaite), ou null. */
  sopranoImpose: number | null
}

const BORNES = [TESSITURES.basse, TESSITURES.tenor, TESSITURES.alto, TESSITURES.soprano] as const
const CENTRES = [48, 57, 64, 69] as const
const POIDS_VOIX = [0.5, 1, 1, 1.5] as const

const pc = (m: number): number => ((m % 12) + 12) % 12

/** Coût d'un mouvement de `d` demi-tons (valeur absolue). Le chromatique est un peu moins cher que le ton. */
export function coutMouvement(d: number): number {
  const a = Math.abs(d)
  if (a === 0) return 0
  if (a === 1) return 1
  if (a === 2) return 1.5
  if (a === 3) return 4
  if (a === 4) return 5
  if (a === 5) return 8
  if (a === 6) return 11
  if (a === 7) return 13
  return 13 + (a - 7) * 2
}

function permutationsUniques(classes: number[]): number[][] {
  if (classes.length <= 1) return [classes]
  const vus = new Set<string>()
  const sortie: number[][] = []
  classes.forEach((c, i) => {
    for (const reste of permutationsUniques([...classes.slice(0, i), ...classes.slice(i + 1)])) {
      const p = [c, ...reste]
      const cle = p.join(',')
      if (!vus.has(cle)) { vus.add(cle); sortie.push(p) }
    }
  })
  return sortie
}

function octaves(classe: number, [bas, haut]: readonly [number, number] | readonly number[]): number[] {
  const r: number[] = []
  for (let m = bas; m <= haut; m++) if (pc(m) === classe) r.push(m)
  return r
}

/** Espacements maximaux : soprano–alto, alto–ténor, ténor–basse. */
interface Espacements { sa: number; at: number; tb: number }
const STRICT: Espacements = { sa: 12, at: 12, tb: 19 }
const LARGE: Espacements = { sa: 14, at: 14, tb: 24 }

/** Toutes les dispositions possibles d'un accord, dans les tessitures, sans croisement. */
export function candidats(a: AccordACabler, esp: Espacements = STRICT): Hauteurs[] {
  const sortie: Hauteurs[] = []
  for (const b of octaves(a.basse, BORNES[0])) {
    for (const [ct, ca, cs] of permutationsUniques([...a.superieures])) {
      if (a.sopranoImpose !== null && cs !== a.sopranoImpose) continue
      for (const t of octaves(ct, BORNES[1])) {
        if (t <= b || t - b > esp.tb) continue
        for (const al of octaves(ca, BORNES[2])) {
          if (al <= t || al - t > esp.at) continue
          for (const s of octaves(cs, BORNES[3])) {
            if (s <= al || s - al > esp.sa) continue
            sortie.push([b, t, al, s])
          }
        }
      }
    }
  }
  return sortie
}

/** Coût propre à une disposition : tessiture, espacement basse–ténor (trop large ou trop serré dans le grave). */
function coutStatique(h: Hauteurs): number {
  let c = 0
  for (let j = 0; j < 4; j++) c += 0.1 * Math.abs(h[j] - CENTRES[j])
  if (h[1] - h[0] > 12) c += 0.5 * (h[1] - h[0] - 12)
  // intervalle trop serré dans le grave (au-dessus de Fa2, tierce ou moins entre basse et ténor) : son boueux
  if (h[0] >= 45 && h[1] - h[0] < 7) c += 1.2 * (7 - (h[1] - h[0]))
  return c
}

/** Quintes et octaves parallèles entre deux dispositions successives. */
export function nbParalleles(p: Hauteurs, q: Hauteurs): number {
  let n = 0
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const di = q[i] - p[i], dj = q[j] - p[j]
    if (di === 0 || dj === 0 || Math.sign(di) !== Math.sign(dj)) continue
    const a = pc(p[j] - p[i]), b = pc(q[j] - q[i])
    if (a === b && (a === 0 || a === 7)) n++
  }
  return n
}

export function coutTransition(p: Hauteurs, q: Hauteurs): number {
  let c = 0
  for (let j = 0; j < 4; j++) c += POIDS_VOIX[j] * coutMouvement(q[j] - p[j])
  return c + 8 * nbParalleles(p, q) + coutStatique(q)
}

/** Mouvement total (en demi-tons) des voix d'une suite de dispositions : mesure de lisibilité. */
export function mouvementTotal(suite: readonly Hauteurs[]): number {
  let s = 0
  for (let i = 1; i < suite.length; i++) for (let j = 0; j < 4; j++) s += Math.abs(suite[i][j] - suite[i - 1][j])
  return s
}

/** Plus grand saut d'une même voix dans la suite. */
export function plusGrandSaut(suite: readonly Hauteurs[]): number {
  let m = 0
  for (let i = 1; i < suite.length; i++) for (let j = 0; j < 4; j++) m = Math.max(m, Math.abs(suite[i][j] - suite[i - 1][j]))
  return m
}

/**
 * Meilleure suite de dispositions (Viterbi). Un accord sans candidat est réalisé avec des espacements
 * élargis, puis avec sa disposition de repère. Une cadence parfaite sans solution est relâchée.
 */
export function conduireLesVoix(accords: readonly AccordACabler[]): Hauteurs[] {
  const liste: Hauteurs[][] = accords.map((a) => {
    let c = candidats(a)
    if (!c.length) c = candidats(a, LARGE)
    if (!c.length && a.sopranoImpose !== null) c = candidats({ ...a, sopranoImpose: null }) // cadence impossible : on la relâche
    if (!c.length) c = candidats({ ...a, sopranoImpose: null }, LARGE)
    return c.length ? c : [a.reference]
  })
  if (!liste.length) return []

  // premier accord : proche de la disposition de repère (comportement historique pour une phrase d'un accord)
  let couts = liste[0].map((h) => coutStatique(h) + 0.3 * h.reduce((s, m, j) => s + Math.abs(m - accords[0].reference[j]), 0))
  const origines: number[][] = []
  for (let i = 1; i < liste.length; i++) {
    const suivant: number[] = [], orig: number[] = []
    for (const q of liste[i]) {
      let meilleur = Infinity, idx = 0
      liste[i - 1].forEach((p, k) => {
        const c = couts[k] + coutTransition(p, q)
        if (c < meilleur) { meilleur = c; idx = k }
      })
      suivant.push(meilleur); orig.push(idx)
    }
    couts = suivant; origines.push(orig)
  }
  let k = couts.indexOf(Math.min(...couts))
  const chemin: Hauteurs[] = new Array(liste.length)
  for (let i = liste.length - 1; i >= 0; i--) {
    chemin[i] = liste[i][k]
    if (i > 0) k = origines[i - 1][k]
  }
  return chemin
}
