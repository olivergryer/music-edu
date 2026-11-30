// ─── Couleurs des notes (affiche de classe : gamme de Do, pastilles colorées) ──
//
// Source unique pour la portée (têtes colorisées), la roue et le clavier.
// Do = rouge, Ré = orange, Mi = jaune, Fa = vert, Sol = vert foncé, La = bleu
// indigo, Si = rouge framboise (distinct du Do).

import type { NoteName } from './types.ts'

export const NOTE_COLORS: Record<NoteName, string> = {
  do: '#d92d2f',
  re: '#f0701a',
  mi: '#f2d20f',
  fa: '#3fae3f',
  sol: '#0e6b4b',
  la: '#2a2f9c',
  si: '#c01f58',
}

// Couleur de texte lisible sur la pastille d'une note (le jaune exige du sombre).
export function textOnNote(name: NoteName): string {
  return name === 'mi' ? '#1a1a1a' : '#ffffff'
}
