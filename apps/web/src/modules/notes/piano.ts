// ─── Clavier de piano de saisie (pur) ─────────────────────────────────────────
//
// 1 ou 2 octaves de Do à Do : 7×n + 1 touches blanches. La réponse est un NOM de
// note, indépendant de l'octave : le Do du haut répond « do » comme celui du bas.
// Les touches noires sont décoratives (repère visuel, pas d'altérations en v1).

import { NOTE_NAMES, type NoteName } from './types.ts'

export type PianoOctaves = 1 | 2

export function pianoWhiteKeys(octaves: PianoOctaves): NoteName[] {
  const n = 7 * octaves + 1
  return Array.from({ length: n }, (_, i) => NOTE_NAMES[i % 7])
}

// Index (0-based) de la touche blanche APRÈS laquelle s'insère une noire :
// après do, ré, fa, sol, la — jamais après mi ni si, ni après la dernière touche.
export function pianoBlackAfter(octaves: PianoOctaves): number[] {
  const n = 7 * octaves + 1
  const out: number[] = []
  for (let i = 0; i < n - 1; i++) if ([0, 1, 3, 4, 5].includes(i % 7)) out.push(i)
  return out
}
