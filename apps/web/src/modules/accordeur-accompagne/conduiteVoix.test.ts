import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TESSITURES } from '../harmonie/dispositions.ts'
import { mouvementTotal, plusGrandSaut, coutMouvement, nbParalleles, type Hauteurs } from './conduiteVoix.ts'
import { PHRASES_FOURNIES } from './phrase.ts'
import { realiserEntree, realiserPhrase } from './realisation.ts'

const suiteDe = (i: number): Hauteurs[] => [...realiserPhrase(PHRASES_FOURNIES[i]).values()].map((r) => r.voix.map((v) => v.midi) as Hauteurs)
const [mozart1, mozart2] = [3, 4]

test('coût : note tenue gratuite, mouvement conjoint (chromatique compris) bien moins cher qu\'un saut', () => {
  assert.equal(coutMouvement(0), 0)
  assert.ok(coutMouvement(1) <= coutMouvement(2))
  assert.ok(coutMouvement(2) < coutMouvement(3) && coutMouvement(4) < coutMouvement(5) && coutMouvement(7) < coutMouvement(9))
})

test('quintes et octaves parallèles repérées', () => {
  assert.equal(nbParalleles([48, 55, 64, 72], [50, 57, 62, 71]), 1)   // basse–ténor : quinte → quinte, même sens
  assert.equal(nbParalleles([48, 55, 64, 72], [48, 57, 62, 71]), 0)   // basse immobile
})

test('Mozart : les voix bougent peu (avant la conduite de voix : 30 et 86 demi-tons, saut max 7)', () => {
  assert.ok(mouvementTotal(suiteDe(mozart1)) <= 20, String(mouvementTotal(suiteDe(mozart1))))
  assert.ok(mouvementTotal(suiteDe(mozart2)) <= 70, String(mouvementTotal(suiteDe(mozart2))))
  assert.ok(plusGrandSaut(suiteDe(mozart1)) <= 7 && plusGrandSaut(suiteDe(mozart2)) <= 7)
})

test('chaque disposition : voix ordonnées sans croisement, dans les tessitures, espacements raisonnables', () => {
  const bornes = [TESSITURES.basse, TESSITURES.tenor, TESSITURES.alto, TESSITURES.soprano]
  for (let i = 0; i < PHRASES_FOURNIES.length; i++) for (const h of suiteDe(i)) {
    h.forEach((m, j) => assert.ok(m >= bornes[j][0] && m <= bornes[j][1], `${PHRASES_FOURNIES[i].nom} ${h}`))
    assert.ok(h[0] < h[1] && h[1] < h[2] && h[2] < h[3], String(h))
    assert.ok(h[3] - h[2] <= 14 && h[2] - h[1] <= 14 && h[1] - h[0] <= 24, String(h))
  }
})

test('cadence parfaite : la tonique est au soprano du dernier accord (V7 → I)', () => {
  const dernier = suiteDe(mozart2).at(-1)!
  assert.equal(dernier[3] % 12, 10)          // Sib
  assert.equal(suiteDe(0).at(-1)![3] % 12, 0)   // cadence I–IV–V7–I en Do : do au soprano
})

test('un accord seul garde la disposition de repère ; les classes de hauteur de chaque accord sont respectées', () => {
  const e = PHRASES_FOURNIES[0].entrees[0]
  const seule = { ...PHRASES_FOURNIES[0], nbMesures: 1, entrees: { 0: e } }
  assert.deepEqual(realiserPhrase(seule).get(0)!.voix.map((v) => v.midi), realiserEntree(e, 48, 0).voix.map((v) => v.midi))
  for (const i of [mozart1, mozart2]) {
    const p = PHRASES_FOURNIES[i]
    for (const [k, r] of realiserPhrase(p)) {
      const neutre = realiserEntree(p.entrees[k], 48, 0)
      assert.deepEqual(r.voix.map((v) => v.midi % 12).sort(), neutre.voix.map((v) => v.midi % 12).sort())
      assert.equal(r.voix[0].midi % 12, neutre.voix[0].midi % 12)   // basse = renversement
    }
  }
})

test('le registre décale tout sans changer la disposition', () => {
  const p = PHRASES_FOURNIES[mozart2]
  const a = realiserPhrase(p), b = realiserPhrase({ ...p, registre: 12 })
  for (const [k, r] of a) r.voix.forEach((v, j) => assert.equal(b.get(k)!.voix[j].midi, v.midi + 12))
})
