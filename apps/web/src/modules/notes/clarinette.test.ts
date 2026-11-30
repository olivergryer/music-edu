// node --test "src/**/*.test.ts"
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CLARINET_LEVELS, clarinetPool, isClarinet } from './clarinette.ts'
import { diatonic, noteNameOf, octaveOf } from './diatonic.ts'

const bounds = (i: number) => {
  const p = clarinetPool(i).map(x => x.diatonicIndex)
  return [Math.min(...p), Math.max(...p)]
}

test('6 niveaux : repères, médium, grave, aigu, suraigu, fluidité', () => {
  assert.deepEqual(CLARINET_LEVELS.map(l => l.id), ['reperes', 'medium', 'grave', 'aigu', 'suraigu', 'fluidite'])
  assert.ok(isClarinet('clarinette-sib') && !isClarinet('flute'))
})

test('repères = do3, mi3, sol3 (clef de sol)', () => {
  const pool = clarinetPool(0)
  assert.deepEqual(pool.map(p => p.diatonicIndex), [diatonic(3, 0), diatonic(3, 2), diatonic(3, 4)])
  assert.deepEqual(pool.map(p => noteNameOf(p.diatonicIndex)), ['do', 'mi', 'sol'])
  assert.ok(pool.every(p => p.clef === 'treble' && octaveOf(p.diatonicIndex) === 3))
})

test('plages : médium sol2→si3, grave mi2→do3, aigu si3→do5, suraigu do5→sol5, fluidité mi2→sol5', () => {
  assert.deepEqual(bounds(1), [diatonic(2, 4), diatonic(3, 6)])
  assert.deepEqual(bounds(2), [diatonic(2, 2), diatonic(3, 0)])
  assert.deepEqual(bounds(3), [diatonic(3, 6), diatonic(5, 0)])
  assert.deepEqual(bounds(4), [diatonic(5, 0), diatonic(5, 4)])
  assert.deepEqual(bounds(5), [diatonic(2, 2), diatonic(5, 4)])
})

test('phases : repères P0, fluidité P2, les autres P1', () => {
  assert.deepEqual(CLARINET_LEVELS.map(l => l.phase), ['P0', 'P1', 'P1', 'P1', 'P1', 'P2'])
})
