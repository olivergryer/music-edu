// ─── Banque d'oscillateurs pour le thread audio ─────────────────────────────────
// La synthèse additive d'un événement (4 voix × 8 à 16 partiels) coûte une trentaine à une quarantaine de
// `Math.sin` par échantillon : plus d'un quart d'un cœur à 48 kHz, et des craquements dès que l'appareil est
// chargé. Ici chaque partiel est engendré par récurrence (une rotation : 4 produits, aucun sinus) ; seuls les
// partiels en transition (glissement de 60 ms vers une nouvelle fréquence) passent par la formule exacte.
// Même signal que `contributionPartiel` à 1e-9 près. Aucune allocation par échantillon.

import { enveloppeVoix, ampPartiel, phasePartiel } from './synthese.ts'
import type { EvenementAccord, Partiel } from './types.ts'

const DEUX_PI = 2 * Math.PI

export class BanqueOscillateurs {
  private evenement: EvenementAccord | null = null
  private fs = 48000
  private nbVoix = 0
  private debut = new Int32Array(0)       // première case de chaque voix (nbVoix + 1 entrées)
  private partiels: Partiel[] = []
  private s = new Float64Array(0)
  private c = new Float64Array(0)
  private cw = new Float64Array(0)
  private sw = new Float64Array(0)
  private amp = new Float64Array(0)
  private glisse = new Uint8Array(0)      // 1 : encore en transition, évalué par la formule exacte

  courant(): EvenementAccord | null { return this.evenement }

  /** Prépare l'événement `e` ; `tau` = temps écoulé depuis son début (non nul si le planning a été remplacé en cours de route). */
  init(e: EvenementAccord, tau: number, fs: number): void {
    this.evenement = e; this.fs = fs
    this.nbVoix = e.voix.length
    let n = 0
    for (const v of e.voix) n += v.partiels.length
    if (this.s.length < n) {
      this.s = new Float64Array(n); this.c = new Float64Array(n); this.cw = new Float64Array(n); this.sw = new Float64Array(n)
      this.amp = new Float64Array(n); this.glisse = new Uint8Array(n)
    }
    if (this.debut.length < this.nbVoix + 1) this.debut = new Int32Array(this.nbVoix + 1)
    this.partiels.length = 0
    let k = 0
    for (let j = 0; j < this.nbVoix; j++) {
      this.debut[j] = k
      for (const p of e.voix[j].partiels) {
        this.partiels.push(p)
        const enTransition = !!e.glissS && p.freqDe !== undefined && p.freqDe !== p.freqHz && tau < e.glissS
        this.glisse[k] = enTransition || (!!e.glissS && p.ampDe !== undefined && tau < e.glissS) ? 1 : 0
        if (!this.glisse[k]) this.armer(k, p, tau)
        k++
      }
    }
    this.debut[this.nbVoix] = k
  }

  /** Oscillateur `k` en régime établi à partir de `tau` (récurrence). */
  private armer(k: number, p: Partiel, tau: number): void {
    const e = this.evenement!
    const ph = phasePartiel(p, tau, e.glissS)
    const w = DEUX_PI * p.freqHz / this.fs
    this.s[k] = Math.sin(ph); this.c[k] = Math.cos(ph)
    this.cw[k] = Math.cos(w); this.sw[k] = Math.sin(w)
    this.amp[k] = ampPartiel(p, tau, e.glissS)
  }

  /** Somme des voix à l'instant `t` (secondes, horloge du planning), enveloppes de voix comprises, avant gain maître. */
  echantillon(t: number, tau: number): number {
    const e = this.evenement!
    let acc = 0
    for (let j = 0; j < this.nbVoix; j++) {
      const env = enveloppeVoix(t, e, e.voix[j])
      const k0 = this.debut[j], k1 = this.debut[j + 1]
      let sv = 0
      for (let k = k0; k < k1; k++) {
        if (this.glisse[k]) {
          const p = this.partiels[k]
          if (e.glissS && tau >= e.glissS) { this.glisse[k] = 0; this.armer(k, p, tau) }
          else { sv += ampPartiel(p, tau, e.glissS) * Math.sin(phasePartiel(p, tau, e.glissS)); continue }
        }
        const s = this.s[k], c = this.c[k]
        sv += this.amp[k] * s
        this.s[k] = s * this.cw[k] + c * this.sw[k]
        this.c[k] = c * this.cw[k] - s * this.sw[k]
      }
      // les oscillateurs avancent même quand l'enveloppe est nulle (phase cohérente)
      if (env !== 0) acc += env * sv
    }
    return acc
  }
}
