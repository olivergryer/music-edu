// ─── Réglages partagés avec l'Accordeur et réglages propres à la page (brief UI v1, § 1.8) ──
// Lecture protégée (stockage indisponible, valeurs invalides) : on retombe sur les défauts.

import type { Referentiel } from './references.ts'
import type { Cle } from './notation.ts'
import { TIMBRES } from './dsp/timbres.ts'
import type { Timbre } from './dsp/types.ts'
import type { MoteurDetection } from './protocole.ts'
import { ANCRAGES, LIAISONS, RACCORD_DEFAUT, raccordDepuisAncienMode, type Ancrage, type Liaison } from './pivots.ts'

export interface ReglagesAccordeur {
  diapason: number
  transpo: string
  ref: Referentiel
  seuil: number
  tempUser: number[]
}

function lire(cle: string): string | null {
  try { return localStorage.getItem(cle) } catch { return null }
}
export function ecrire(cle: string, v: string): void {
  try { localStorage.setItem(cle, v) } catch { /* stockage indisponible */ }
}

export function lireReglagesAccordeur(): ReglagesAccordeur {
  const d = parseFloat(lire('acc_diapason') ?? '')
  const s = parseInt(lire('acc_seuil') ?? '', 10)
  const r = lire('acc_ref')
  let tempUser: number[] = []
  try { const t = JSON.parse(lire('acc_temperament_user') ?? '[]'); if (Array.isArray(t)) tempUser = t.map(Number).map(x => (Number.isFinite(x) ? x : 0)) } catch { /* défaut */ }
  return {
    diapason: Number.isFinite(d) && d > 400 && d < 480 ? d : 442,
    transpo: lire('acc_transpo') || 'C',
    ref: r === 'tempere' || r === 'utilisateur' || r === '5-limite' ? r : '5-limite',
    seuil: Number.isFinite(s) && s > 0 ? s : 5,
    tempUser,
  }
}

export type ModeAffichageAcc = 'live' | 'fin'
export type VueAccord = 'horloge' | 'echelle'
export type PolitiqueEcho = 'auto' | 'activee' | 'desactivee'

export interface ReglagesPage {
  cle: Cle
  affichage: ModeAffichageAcc
  vueAccord: VueAccord
  echo: PolitiqueEcho
  installVu: boolean
  moteur: MoteurDetection
  ancrage: Ancrage            // où se place chaque accord (voir pivots.ts)
  liaison: Liaison            // notes communes entre accords
}

export function lireReglagesPage(): ReglagesPage {
  const c = lire('acc_cle'), a = lire('acc_affichage'), v = lire('acc_vue_accord'), e = lire('acc_echo'), mo = lire('acc_moteur'), an = lire('acc_ancrage'), li = lire('acc_liaison')
  const ancien = raccordDepuisAncienMode(lire('acc_pivot'))      // ancien réglage unique, repris tant que les nouveaux n'existent pas
  return {
    cle: c === 'fa' ? 'fa' : 'sol',
    affichage: a === 'fin' ? 'fin' : 'live',
    vueAccord: v === 'echelle' ? 'echelle' : 'horloge',
    echo: e === 'activee' || e === 'desactivee' ? e : 'auto',
    installVu: lire('acc_install_vu') === '1',
    moteur: mo === 'nouveau' ? 'nouveau' : 'ancien',
    ancrage: ANCRAGES.find(m => m === an) ?? ancien?.ancrage ?? RACCORD_DEFAUT.ancrage,
    liaison: LIAISONS.find(m => m === li) ?? ancien?.liaison ?? RACCORD_DEFAUT.liaison,
  }
}

/** iPhone seulement (l'iPad n'est pas concerné par le bandeau). */
export function estIPhone(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return /iPhone/.test(ua)
}
export function estIOS(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document)
}

/** Annulation d'écho : activée sur iOS, désactivée ailleurs (conclusions du spike), sauf choix explicite. */
export function echoEffectif(p: PolitiqueEcho): 'activee' | 'desactivee' {
  if (p === 'activee' || p === 'desactivee') return p
  return estIOS() ? 'activee' : 'desactivee'
}

/**
 * Boucle, volume et arrangement (octaves et timbres des deux mains) : réglages de la page, indépendants de la
 * phrase choisie (le tempo, lui, fait partie de la phrase).
 */
export interface PrefsLecture {
  boucle: boolean
  volume: number
  octaveBasse: number     // décalage de la basse, en octaves
  octaveMain: number      // décalage des trois voix du dessus (« main droite »), en octaves
  timbreBasse: Timbre
  timbreMain: Timbre
}

export const OCTAVE_MIN = -1
export const OCTAVE_MAX = 2

function lireOctave(cle: string): number {
  const v = parseInt(lire(cle) ?? '', 10)
  return Number.isInteger(v) && v >= OCTAVE_MIN && v <= OCTAVE_MAX ? v : 0
}
const lireTimbre = (cle: string): Timbre => TIMBRES.find(t => t === lire(cle)) ?? 'standard'

export function lirePrefsLecture(): PrefsLecture {
  const v = parseFloat(lire('acc_volume') ?? '')
  return {
    boucle: lire('acc_boucle') !== '0', volume: Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8,
    octaveBasse: lireOctave('acc_octave_basse'), octaveMain: lireOctave('acc_octave_main'),
    timbreBasse: lireTimbre('acc_timbre_basse'), timbreMain: lireTimbre('acc_timbre_main'),
  }
}

export function memoriserPrefsLecture(p: PrefsLecture): void {
  ecrire('acc_boucle', p.boucle ? '1' : '0'); ecrire('acc_volume', String(p.volume))
  ecrire('acc_octave_basse', String(p.octaveBasse)); ecrire('acc_octave_main', String(p.octaveMain))
  ecrire('acc_timbre_basse', p.timbreBasse); ecrire('acc_timbre_main', p.timbreMain)
}
