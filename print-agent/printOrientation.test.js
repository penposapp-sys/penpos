import assert from 'node:assert/strict'
import test from 'node:test'
import { getPrintOrientation } from './printOrientation.js'

test('label PDFs print in landscape orientation', () => {
  assert.equal(getPrintOrientation('label'), 'landscape')
})

test('non-label PDFs keep portrait orientation', () => {
  assert.equal(getPrintOrientation('receipt'), 'portrait')
})
