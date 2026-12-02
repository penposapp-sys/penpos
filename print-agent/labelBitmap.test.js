import assert from 'node:assert/strict'
import test from 'node:test'
import { invertTsplBitmap } from './labelBitmap.js'

test('inverts black and white pixels in the TSPL bitmap', () => {
  assert.deepEqual(invertTsplBitmap(Buffer.from([0b10100000]), 8), Buffer.from([0b01011111]))
})

test('inverts every row in the TSPL bitmap', () => {
  assert.deepEqual(
    invertTsplBitmap(Buffer.from([0b00000000, 0b11111111, 0b10000001]), 8),
    Buffer.from([0b11111111, 0b00000000, 0b01111110])
  )
})

test('sets unused bits white when bitmap width is not byte-aligned', () => {
  assert.deepEqual(invertTsplBitmap(Buffer.from([0b10100000]), 5), Buffer.from([0b01011111]))
})
