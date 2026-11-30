// ─── Timbres de l'accompagnement ───────────────────────────────────────────────
// Tous additifs et STATIONNAIRES : partiels exactement harmoniques, amplitudes constantes, ni vibrato
// ni chorus ni inharmonicité. C'est ce qui permet de régler les accords en intonation juste et à
// l'analyse de connaître exactement le playback pour le soustraire. Un timbre ne change que le spectre
// (quels partiels, avec quelle amplitude) et la durée des rampes d'attaque et de relâchement.
// Un son qui s'éteint (piano) ou qui vibre (cordes réelles) n'est pas possible ici.

import type { Partiel, Timbre } from './types.ts'

export interface ProfilTimbre {
  libelle: string
  aide: string
  /** Rangs des partiels présents (ceux d'amplitude nulle sont absents, pas à zéro). */
  rangs: number[]
  amplitude: (k: number) => number
  attaqueS: number
  relachementS: number
}

const de1 = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1)

export const PROFILS_TIMBRE: Record<Timbre, ProfilTimbre> = {
  standard: {
    libelle: 'Standard', aide: 'Le son d’origine : 8 partiels en 1/k, attaque 20 ms.',
    rangs: de1(8), amplitude: k => 1 / k, attaqueS: 0.020, relachementS: 0.050,
  },
  doux: {
    libelle: 'Doux', aide: 'Peu d’aigus (partiels en 1/k²) : proche d’une flûte ou d’un orgue doux. Attaque 40 ms.',
    rangs: de1(8), amplitude: k => 1 / (k * k), attaqueS: 0.040, relachementS: 0.060,
  },
  creux: {
    libelle: 'Creux', aide: 'Harmoniques impairs seulement : proche d’une clarinette ou d’un bourdon. Attaque 30 ms.',
    rangs: [1, 3, 5, 7, 9, 11, 13, 15], amplitude: k => 1 / k, attaqueS: 0.030, relachementS: 0.060,
  },
  cordes: {
    libelle: 'Cordes', aide: 'Spectre riche (10 partiels), attaque lente de 120 ms, sans vibrato ni ensemble.',
    rangs: de1(10), amplitude: k => 1 / k, attaqueS: 0.120, relachementS: 0.080,
  },
}

export const TIMBRES: readonly Timbre[] = ['standard', 'doux', 'creux', 'cordes']

export const profilTimbre = (t?: Timbre): ProfilTimbre => PROFILS_TIMBRE[t ?? 'standard'] ?? PROFILS_TIMBRE.standard

export function partielsDeTimbre(freqHz: number, timbre?: Timbre): Partiel[] {
  const p = profilTimbre(timbre)
  return p.rangs.map(k => ({ k, freqHz: k * freqHz, amp: p.amplitude(k), phase0: 0 }))
}
