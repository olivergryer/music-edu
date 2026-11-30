import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ajouterNote } from './dsp/eleveSynthetique.ts'
import { analyserEnregistrement } from './dsp/pipeline.ts'
import { prochaineFrontiere, remplacerAPartirDe } from './dsp/reglages.ts'
import { ATTAQUE_S, enveloppeVoix, rendrePlayback } from './dsp/synthese.ts'
import { PROFILS_TIMBRE, TIMBRES, partielsDeTimbre } from './dsp/timbres.ts'
import type { Voix } from './dsp/types.ts'
import { PHRASES_FOURNIES, type Phrase } from './phrase.ts'
import { construirePlanningPhrase } from './planningPhrase.ts'
import { realiserPhrase } from './realisation.ts'
import { NOUVEAU_DEFAUT, optionsPipelineDe } from './reglagesNouveau.ts'

const mozart = PHRASES_FOURNIES[4]

test('octaves : la basse et la main droite se décalent séparément, en octaves entières', () => {
  const ref = [...realiserPhrase(mozart).values()]
  const dec = [...realiserPhrase({ ...mozart, octaveBasse: -1, octaveMain: 1 }).values()]
  dec.forEach((r, i) => {
    assert.equal(r.voix[0].midi, ref[i].voix[0].midi - 12)
    for (let j = 1; j < 4; j++) assert.equal(r.voix[j].midi, ref[i].voix[j].midi + 12)
    assert.equal(r.basse, ref[i].basse)                       // `basse` reste hors réglage
    assert.deepEqual(r.voix.map(v => v.role), ref[i].voix.map(v => v.role))
  })
  // la main droite garde ses espacements
  const ecarts = (r: typeof ref[number]) => [r.voix[2].midi - r.voix[1].midi, r.voix[3].midi - r.voix[2].midi]
  dec.forEach((r, i) => assert.deepEqual(ecarts(r), ecarts(ref[i])))
  // se cumule avec `registre`
  const reg = [...realiserPhrase({ ...mozart, registre: 12, octaveBasse: 1 }).values()]
  assert.equal(reg[0].voix[0].midi, ref[0].voix[0].midi + 24); assert.equal(reg[0].voix[1].midi, ref[0].voix[1].midi + 12)
})

test('timbres : partiels exactement harmoniques, amplitudes strictement positives, un timbre par main dans le planning', () => {
  for (const t of TIMBRES) {
    const p = partielsDeTimbre(220, t)
    assert.ok(p.length >= 8 && p.every(x => x.amp > 0 && Math.abs(x.freqHz - x.k * 220) < 1e-9), t)
    assert.ok(PROFILS_TIMBRE[t].aide.length > 20)
  }
  assert.ok(partielsDeTimbre(220, 'creux').every(x => x.k % 2 === 1))
  const { planning } = construirePlanningPhrase({ ...mozart, timbreBasse: 'creux', timbreMain: 'cordes' }, { sampleRate: 48000, sansGain: true })
  const e = planning.evenements[0]
  assert.equal(e.voix[0].timbre, 'creux'); assert.ok(e.voix[0].partiels.every(p => p.k % 2 === 1))
  e.voix.slice(1).forEach(v => { assert.equal(v.timbre, 'cordes'); assert.equal(v.partiels.length, 10) })
})

test('timbres : l\'attaque dure celle du timbre, et l\'« attaque » déclarée à l\'analyse est retardée de l\'écart avec l\'attaque standard', () => {
  const v: Voix = { midi: 60, cents: 0, freqHz: 262, partiels: [], timbre: 'cordes' }
  const ev = { tDebut: 0, tFin: 2 }
  assert.ok(Math.abs(enveloppeVoix(0.06, ev, v) - 0.5) < 1e-9)                       // 60 ms sur 120 ms
  assert.equal(enveloppeVoix(0.06, ev, { ...v, timbre: 'standard' }), 1)
  const std = construirePlanningPhrase({ ...mozart, timbreBasse: 'standard', timbreMain: 'standard' }, { sampleRate: 48000, sansGain: true }).planning.evenements[0]
  const cor = construirePlanningPhrase({ ...mozart, timbreBasse: 'cordes', timbreMain: 'cordes' }, { sampleRate: 48000, sansGain: true }).planning.evenements[0]
  assert.ok(Math.abs(cor.attaques[0] - std.attaques[0] - (PROFILS_TIMBRE.cordes.attaqueS - ATTAQUE_S)) < 1e-9)
})

test('arrangement à chaud : le nouveau planning prend le relais à la frontière, sans liaison orpheline', () => {
  const avant = construirePlanningPhrase({ ...mozart, timbreMain: 'standard' }, { sampleRate: 48000, ancrage: 'pivot', liaison: 'liee', dureeS: 30, sansGain: true })
  const apres = construirePlanningPhrase({ ...mozart, timbreMain: 'doux', octaveMain: 1 }, { sampleRate: 48000, ancrage: 'pivot', liaison: 'liee', dureeS: 30, t0Force: avant.t0, sansGain: true })
  const tc = prochaineFrontiere(avant.planning, 3, 0.2)!
  const m = remplacerAPartirDe(avant.planning, apres.planning, tc)
  const i = m.evenements.findIndex(e => Math.abs(e.tDebut - tc) < 1e-6)
  assert.ok(i > 0)
  assert.ok(m.evenements[i].voix.every(v => !v.lieAvant) && m.evenements[i].glissS === undefined)   // la liaison vers l'ancien événement est coupée
  assert.ok(m.evenements[i - 1].voix.every(v => !v.lieApres))
  assert.equal(m.evenements[i].voix[3].timbre, 'doux'); assert.equal(m.evenements[i - 1].voix[3].timbre, 'standard')
  for (let k = 1; k < m.evenements.length; k++) assert.ok(m.evenements[k].tDebut >= m.evenements[k - 1].tDebut)
})

// ── l'analyse reste valable avec chaque timbre ────────────────────────────────────
const FS = 48000
const cad = PHRASES_FOURNIES[0]
const une: Phrase = { ...cad, tempo: 60, nbMesures: 2, boucle: false, decompte: 0 as const, entrees: { 0: { ...cad.entrees[0], formule: 'noire' as const } } }
const ref = (m: number): number => 442 * Math.pow(2, (m - 69) / 12)
function bruit(n: number, amp: number): Float32Array {
  let g = 12345
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) { g = (g * 1664525 + 1013904223) >>> 0; x[i] = amp * 2 * (g / 4294967296 - 0.5) }
  return x
}
function essai(timbre: (typeof TIMBRES)[number], midi: number | null): { presentes: number; bonnes: number; total: number } {
  const { planning } = construirePlanningPhrase({ ...une, timbreBasse: timbre, timbreMain: timbre }, { sampleRate: FS })
  const ev = planning.evenements[0]
  const N = Math.round((ev.tFin + 0.5) * FS)
  const micro = rendrePlayback(planning, N)
  const b = bruit(N, 0.001)
  for (let i = 0; i < N; i++) micro[i] += b[i]
  if (midi) { const el = new Float32Array(N); ajouterNote(el, FS, { tDebut: ev.tDebut + 0.3, duree: 0.65, f0Hz: ref(midi), famille: 'ancheSimple', niveau: 0.05 }); for (let i = 0; i < N; i++) micro[i] += el[i] }
  const { trames } = analyserEnregistrement(micro, FS, planning, { ...optionsPipelineDe(NOUVEAU_DEFAUT), depuisS: ev.tDebut, jusqueS: ev.tFin })
  const fen = trames.filter(t => t.t > ev.tDebut + 0.5 && t.t < ev.tDebut + 0.9)
  return {
    presentes: trames.filter(t => t.presence).length, total: fen.length,
    bonnes: fen.filter(t => t.presence && t.f0Hz && midi && Math.abs(1200 * Math.log2(t.f0Hz / ref(midi))) < 50).length,
  }
}

for (const t of TIMBRES) {
  test(`analyse avec le timbre « ${t} » : aucune fausse note sans élève, note de l'élève retrouvée`, () => {
    assert.equal(essai(t, null).presentes, 0)
    const r = essai(t, 62)
    assert.ok(r.bonnes >= r.total - 1 && r.total >= 6, JSON.stringify(r))
  })
}

// ── banque d'oscillateurs du thread audio : même signal que la formule exacte, bien moins de calcul ──
import { BanqueOscillateurs } from './dsp/oscillateurs.ts'
import { appliquerReglage } from './dsp/reglages.ts'

function rendreParBanque(planning: ReturnType<typeof construirePlanningPhrase>['planning'], n: number, fs: number, n0 = 0): Float32Array {
  const banque = new BanqueOscillateurs()
  const out = new Float32Array(n)
  let idx = 0
  const ev = planning.evenements
  for (let i = 0; i < n; i++) {
    const t = (n0 + i) / fs
    while (idx < ev.length && t >= ev[idx].tFin) idx++
    const e = idx < ev.length ? ev[idx] : null
    if (e && t >= e.tDebut) {
      const tau = t - e.tDebut
      if (banque.courant() !== e) banque.init(e, tau, fs)
      out[i] = planning.gain * banque.echantillon(t, tau)
    }
  }
  return out
}

test('banque d\'oscillateurs : identique à la synthèse exacte, liaisons et glissements compris, timbre cordes', () => {
  const fs = 16000
  const { planning } = construirePlanningPhrase({ ...mozart, timbreBasse: 'cordes', timbreMain: 'creux' }, { sampleRate: fs, avecDecompte: false, dureeS: 6, ancrage: 'pivot', liaison: 'liee' })
  const n = 5 * fs
  const exact = rendrePlayback(planning, n), banque = rendreParBanque(planning, n, fs)
  let ecart = 0, crete = 0
  for (let i = 0; i < n; i++) { ecart = Math.max(ecart, Math.abs(exact[i] - banque[i])); crete = Math.max(crete, Math.abs(exact[i])) }
  assert.ok(crete > 0.05 && ecart < 1e-4 * crete, `écart ${ecart} pour une crête de ${crete}`)
})

test('banque d\'oscillateurs : identique aussi après un réglage à chaud (coupure + transition de 30 ms) et un remplacement de planning', () => {
  const fs = 16000
  const { planning } = construirePlanningPhrase({ ...une, tempo: 120 }, { sampleRate: fs, dureeS: 4 })
  const regle = appliquerReglage(planning, 0, '3', { cents: 20, volume: 0.4 }, 1.0)
  const n = 3 * fs
  const exact = rendrePlayback(regle, n), banque = rendreParBanque(regle, n, fs)
  let ecart = 0, crete = 0
  for (let i = 0; i < n; i++) { ecart = Math.max(ecart, Math.abs(exact[i] - banque[i])); crete = Math.max(crete, Math.abs(exact[i])) }
  assert.ok(crete > 0.05 && ecart < 1e-4 * crete, `écart ${ecart} pour une crête de ${crete}`)
})

test('banque d\'oscillateurs : bien moins de calcul que la formule exacte', () => {
  const fs = 48000
  const { planning } = construirePlanningPhrase({ ...mozart, timbreBasse: 'cordes', timbreMain: 'cordes' }, { sampleRate: fs, dureeS: 8, ancrage: 'pivot', liaison: 'liee' })
  const n = 2 * fs
  const t0 = performance.now(); rendrePlayback(planning, n); const exact = performance.now() - t0
  const t1 = performance.now(); rendreParBanque(planning, n, fs); const banque = performance.now() - t1
  assert.ok(banque < exact / 2, `banque ${banque.toFixed(0)} ms, exact ${exact.toFixed(0)} ms`)
})
