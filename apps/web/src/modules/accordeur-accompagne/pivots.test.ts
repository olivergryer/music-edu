import { test } from 'node:test'
import assert from 'node:assert/strict'
import { partielsDe, rendrePlayback } from './dsp/synthese.ts'
import type { EvenementAccord, Planning, Voix } from './dsp/types.ts'
import { PHRASES_FOURNIES } from './phrase.ts'
import { construirePlanningPhrase } from './planningPhrase.ts'
import { GLISSE_PIVOT_S, appliquerPivots, decalageCentsAu, voixCommunes } from './pivots.ts'

const FS = 16000
const voix = (midi: number, cents: number): Voix => {
  const freqHz = 440 * Math.pow(2, (midi - 69) / 12) * Math.pow(2, cents / 1200)
  return { midi, cents, freqHz, partiels: partielsDe(freqHz) }
}
const ev = (entree: number, tDebut: number, tFin: number, voixs: Voix[]): EvenementAccord =>
  ({ tDebut, tFin, accordId: `e${entree}`, accordage: 'juste', voix: voixs, formule: 'tenu', attaques: [tDebut], entree })

// accord A : [60 à 0 ¢, 64 à −14 ¢] ; accord B : [60 à +2 ¢ (autre rôle), 67 à 0 ¢] ; seule la voix 0 est commune
const A = () => ev(0, 0, 1, [voix(60, 0), voix(64, -14)])
const B = () => ev(1, 1, 2, [voix(60, 2), voix(67, 0)])
const C = () => ev(0, 2, 3, [voix(60, 0), voix(64, -14)])   // retour au début de la phrase

test('mode « role » : planning inchangé', () => {
  const evs = [A(), B()]
  assert.deepEqual(appliquerPivots(evs, 'role'), evs)
})

test('voix communes : même voix, même note MIDI', () => {
  assert.deepEqual(voixCommunes(A(), B()), [0])
})

test('mode « glisse » : la note commune est liée, glisse de sa hauteur d\'arrivée, les autres voix sont ré-attaquées', () => {
  const [a, b] = appliquerPivots([A(), B()], 'glisse')
  assert.ok(a.voix[0].lieApres && !a.voix[1].lieApres)
  assert.ok(b.voix[0].lieAvant && !b.voix[1].lieAvant)
  assert.equal(b.glissS, GLISSE_PIVOT_S)
  assert.ok(Math.abs(b.voix[0].partiels[0].freqDe! - A().voix[0].freqHz) < 1e-9)       // part de la fréquence de l'accord précédent
  assert.ok(Math.abs(b.voix[0].freqHz - B().voix[0].freqHz) < 1e-9)                     // arrive à celle du nouveau rôle (pas de dérive)
  assert.equal(b.voix[1].partiels[0].freqDe, undefined)
  assert.equal(b.decalageCents, undefined)
})

test('mode « glisse » : signal continu et sans creux à la jonction (contre un creux avec ré-attaque)', () => {
  const rendu = (mode: 'role' | 'glisse') => {
    const evs = appliquerPivots([ev(0, 0, 0.5, [voix(60, 0)]), ev(1, 0.5, 1, [voix(60, 2)])], mode)
    const p: Planning = { sampleRate: FS, latenceBoucleMs: 0, evenements: evs, gain: 0.1 }
    return rendrePlayback(p, FS)
  }
  const rmsAutour = (x: Float32Array, t: number) => { let s = 0; const i0 = Math.round((t - 0.01) * FS), i1 = Math.round((t + 0.01) * FS); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return Math.sqrt(s / (i1 - i0)) }
  const rmsAvant = (x: Float32Array) => rmsAutour(x, 0.4)
  const lie = rendu('glisse'), role = rendu('role')
  assert.ok(rmsAutour(lie, 0.5) > 0.9 * rmsAvant(lie), 'pas de creux lié')
  assert.ok(rmsAutour(role, 0.5) < 0.8 * rmsAvant(role), 'creux avec ré-attaque')
  // pas de saut de phase : écart d'échantillon à échantillon borné par la pente maximale du signal
  let pente = 0, maxLie = 0
  for (let i = 1; i < lie.length; i++) maxLie = Math.max(maxLie, Math.abs(lie[i] - lie[i - 1]))
  for (let i = 1; i < 0.4 * FS; i++) pente = Math.max(pente, Math.abs(lie[i] - lie[i - 1]))
  assert.ok(maxLie < 1.15 * pente, `${maxLie} ${pente}`)
})

test('mode « pivot » : la note commune garde sa hauteur, le nouvel accord se décale en bloc, dérive notée', () => {
  const [a, b] = appliquerPivots([A(), B()], 'pivot')
  assert.ok(Math.abs(b.voix[0].freqHz - a.voix[0].freqHz) < 1e-9)
  const base = B()
  const decal = 1200 * Math.log2(a.voix[0].freqHz / base.voix[0].freqHz)
  assert.ok(Math.abs(decal - -2) < 0.05)
  assert.ok(Math.abs(b.decalageCents! - decal) < 1e-9)
  assert.ok(Math.abs(1200 * Math.log2(b.voix[1].freqHz / base.voix[1].freqHz) - decal) < 1e-9)   // même décalage pour toutes les voix
  assert.ok(Math.abs(b.voix[1].cents - (base.voix[1].cents + decal)) < 1e-9)
})

test('mode « pivot » : la dérive se cumule d\'accord en accord, repart de zéro au retour au début, et suit les ré-attaques', () => {
  const B2 = { ...B(), tDebut: 1.5, tFin: 2 }, B1 = { ...B(), tFin: 1.5 }
  const evs = appliquerPivots([A(), B1, B2, { ...C(), tDebut: 2, tFin: 3 }], 'pivot')
  assert.ok(Math.abs(evs[2].decalageCents! - evs[1].decalageCents!) < 1e-12)           // ré-attaque du même accord : même dérive
  assert.ok(Math.abs(evs[2].voix[1].freqHz - evs[1].voix[1].freqHz) < 1e-9)
  assert.ok(!evs[2].voix[0].lieAvant)                                                  // ré-attaque : pas de liaison
  assert.equal(evs[3].decalageCents, undefined)                                        // boucle : dérive remise à zéro
  assert.ok(Math.abs(evs[3].voix[1].freqHz - C().voix[1].freqHz) < 1e-9)
  assert.equal(decalageCentsAu(evs, 1.2), evs[1].decalageCents)
  assert.equal(decalageCentsAu(evs, 0.5), 0)
})

test('Mozart : tous les modes donnent un planning cohérent (voix finies, liaisons seulement entre accords contigus)', () => {
  for (const mode of ['role', 'glisse', 'pivot'] as const) {
    for (const p of PHRASES_FOURNIES.slice(3)) {
      const { planning } = construirePlanningPhrase({ ...p, boucle: true }, { sampleRate: 48000, avecDecompte: true, dureeS: 20, pivot: mode })
      planning.evenements.forEach((e, i) => {
        e.voix.forEach(v => { assert.ok(Number.isFinite(v.freqHz) && v.freqHz > 30 && v.freqHz < 3000) })
        const suivant = planning.evenements[i + 1]
        if (e.voix.some(v => v.lieApres)) {
          assert.ok(suivant && Math.abs(suivant.tDebut - e.tFin) < 1e-6 && suivant.entree !== e.entree, `${p.nom} ${mode} ${i}`)
          e.voix.forEach((v, j) => { if (v.lieApres) assert.ok(suivant.voix[j].lieAvant && suivant.voix[j].midi === v.midi) })
        }
      })
      if (mode === 'role') assert.ok(planning.evenements.every(e => e.voix.every(v => !v.lieAvant && !v.lieApres)))
      else assert.ok(planning.evenements.some(e => e.voix.some(v => v.lieAvant)), `${p.nom} ${mode}`)
    }
  }
})
