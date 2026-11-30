// node --test "src/**/*.test.ts"
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { pianoWhiteKeys, pianoBlackAfter } from './piano.ts'
import { NOTE_COLORS } from './noteColors.ts'
import { NOTE_NAMES } from './types.ts'

test('1 octave = 8 touches blanches Do→Do, 2 octaves = 15', () => {
  const one = pianoWhiteKeys(1)
  assert.equal(one.length, 8)
  assert.deepEqual([one[0], one[7]], ['do', 'do'])
  const two = pianoWhiteKeys(2)
  assert.equal(two.length, 15)
  assert.deepEqual([two[0], two[7], two[14]], ['do', 'do', 'do'])
})

test('touches noires : 5 par octave, jamais après mi/si ni après la dernière', () => {
  assert.equal(pianoBlackAfter(1).length, 5)
  assert.equal(pianoBlackAfter(2).length, 10)
  for (const i of pianoBlackAfter(2)) {
    const name = pianoWhiteKeys(2)[i]
    assert.ok(name !== 'mi' && name !== 'si')
    assert.ok(i < 14)
  }
})

test('une couleur distincte par note', () => {
  assert.equal(new Set(NOTE_NAMES.map(n => NOTE_COLORS[n])).size, 7)
})
