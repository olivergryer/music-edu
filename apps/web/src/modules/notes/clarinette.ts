// ─── Progression « Clarinette » (dev) ─────────────────────────────────────────
//
// Six niveaux, tous en clef de Sol, notes ÉCRITES (hauteur sonnante jamais
// lue par le module Notes — §5.4). Index diatoniques en octave FR (do3 = do central).
//
//   Repères   : do3 · mi3 · sol3 (3 notes ancres, sans chrono)
//   Médium    : sol2 → si3
//   Grave     : mi2 → do3
//   Aigu      : si3 → do5
//   Suraigu   : do5 → sol5
//   Fluidité  : mi2 → sol5 (lignes au curseur)
//
// Données pures : modifier une borne = changer une ligne de CLARINET_LEVELS.

import type { Clef, NoteItem, Phase } from './types.ts'
import { diatonic } from './diatonic.ts'

const n = diatonic

export const CLARINET_ID = 'clarinette-sib'
export const CLARINET_CLEF: Clef = 'treble'

export interface ClarinetLevel {
  id: string
  label: string
  desc: string
  phase: Phase                             // mécanique de jeu (étayage, chrono, lignes)
  landmarks?: number[]                     // P0 : notes ancres
  range?: { low: number; high: number }    // autres niveaux : plage continue
}

export const CLARINET_LEVELS: ClarinetLevel[] = [
  { id: 'reperes',   label: 'Repères',   desc: 'Do 3, Mi 3, Sol 3 — sans chrono, noms visibles.', phase: 'P0', landmarks: [n(3, 0), n(3, 2), n(3, 4)] },
  { id: 'medium',    label: 'Médium',    desc: 'De Sol 2 à Si 3.',                                phase: 'P1', range: { low: n(2, 4), high: n(3, 6) } },
  { id: 'grave',     label: 'Grave',     desc: 'De Mi 2 à Do 3.',                                 phase: 'P1', range: { low: n(2, 2), high: n(3, 0) } },
  { id: 'aigu',      label: 'Aigu',      desc: 'De Si 3 à Do 5.',                                 phase: 'P1', range: { low: n(3, 6), high: n(5, 0) } },
  { id: 'suraigu',   label: 'Suraigu',   desc: 'De Do 5 à Sol 5.',                                phase: 'P1', range: { low: n(5, 0), high: n(5, 4) } },
  { id: 'fluidite',  label: 'Fluidité',  desc: 'De Mi 2 à Sol 5, en lignes au curseur.',          phase: 'P2', range: { low: n(2, 2), high: n(5, 4) } },
]

export function isClarinet(id: string): boolean {
  return id === CLARINET_ID
}

export function clarinetLevel(index: number): ClarinetLevel {
  return CLARINET_LEVELS[Math.max(0, Math.min(index, CLARINET_LEVELS.length - 1))]
}

export function clarinetPool(index: number): NoteItem[] {
  const lvl = clarinetLevel(index)
  const idxs = lvl.landmarks
    ? [...lvl.landmarks].sort((a, b) => a - b)
    : Array.from({ length: lvl.range!.high - lvl.range!.low + 1 }, (_, i) => lvl.range!.low + i)
  return idxs.map(i => ({ id: `${CLARINET_CLEF}:${i}`, clef: CLARINET_CLEF, diatonicIndex: i }))
}
