import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PHRASES_FOURNIES } from '../phrase.ts'
import { construirePlanningPhrase } from '../planningPhrase.ts'
import { NOUVEAU_DEFAUT, optionsPipelineDe } from '../reglagesNouveau.ts'
import { ajouterNote } from './eleveSynthetique.ts'
import { analyserEnregistrement, noteSurAccord } from './pipeline.ts'
import { rendrePlayback } from './synthese.ts'

const FS = 48000
const cad = PHRASES_FOURNIES[0]
const phrase = { ...cad, tempo: 60, nbMesures: 2, boucle: false, decompte: 0 as const, entrees: { 0: { ...cad.entrees[0], formule: 'noire' as const } } }
const { planning } = construirePlanningPhrase(phrase, { sampleRate: FS })
const ev = planning.evenements[0]
const N = Math.round((ev.tFin + 0.5) * FS)
const base = rendrePlayback(planning, N)
const ref = (m: number) => 442 * Math.pow(2, (m - 69) / 12)

/** Bruit pseudo-aléatoire reproductible. */
function bruit(n: number, amp: number): Float32Array {
  let g = 12345
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) { g = (g * 1664525 + 1013904223) >>> 0; x[i] = amp * 2 * (g / 4294967296 - 0.5) }
  return x
}

function presenceCorrecte(midi: number | null, niveau: number, excesAccordDb: number): number {
  const micro = Float32Array.from(base)
  const b = bruit(N, 0.004)
  for (let i = 0; i < N; i++) micro[i] += b[i]
  if (midi) {
    const el = new Float32Array(N)
    ajouterNote(el, FS, { tDebut: ev.tDebut + 0.2, duree: 0.7, f0Hz: ref(midi), famille: 'ancheSimple', niveau })
    for (let i = 0; i < N; i++) micro[i] += el[i]
  }
  const o = { ...optionsPipelineDe({ ...NOUVEAU_DEFAUT, excesAccordDb }), depuisS: ev.tDebut, jusqueS: ev.tFin }
  const { trames } = analyserEnregistrement(micro, FS, planning, o)
  const fen = trames.filter(t => t.t > ev.tDebut + 0.35 && t.t < ev.tDebut + 0.85)
  return fen.filter(t => t.presence && t.f0Hz && (midi ? Math.abs(1200 * Math.log2(t.f0Hz / ref(midi))) < 50 : true)).length
}

test('noteSurAccord : exige l\'excès sur la fondamentale ET sur un autre harmonique', () => {
  const partiels = [131, 262, 393, 524].map(freqHz => ({ freqHz }))
  assert.equal(noteSurAccord([131, 262], partiels, [0, 5, 0, 0], 2), null)          // 1 seul partiel
  assert.equal(noteSurAccord([131, 262], partiels, [5, 5, 0, 0], 2), 131)           // 131 + 262
  assert.equal(noteSurAccord([131, 262], partiels, [0, 5, 0, 5], 2), 262)           // 262 + 524, sans excès sur 131
  assert.equal(noteSurAccord([131, 262], partiels, [1, 1, 1, 1], 2), null)          // sous le seuil
})

test('note jouée sur une voix de l\'accord (Do 60) : perdue sans le réglage, retrouvée avec', () => {
  assert.equal(presenceCorrecte(60, 0.04, 0), 0)
  assert.ok(presenceCorrecte(60, 0.04, 2) >= 8)
})

test('pas de fausse note sans élève avec le réglage par défaut ni très sensible', () => {
  assert.equal(presenceCorrecte(null, 0, NOUVEAU_DEFAUT.excesAccordDb), 0)
  assert.equal(presenceCorrecte(null, 0, 1), 0)
})
