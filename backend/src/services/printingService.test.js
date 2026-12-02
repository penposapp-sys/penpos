import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePrintJobPayloadType } from './printingService.js'

test('raw payload types remain raw', () => {
  assert.equal(normalizePrintJobPayloadType('label', 'raw'), 'raw')
  assert.equal(normalizePrintJobPayloadType('receipt', 'raw'), 'raw')
})

test('legacy HTML label jobs are sent as raw while other formats are preserved', () => {
  assert.equal(normalizePrintJobPayloadType('label', 'html'), 'raw')
  assert.equal(normalizePrintJobPayloadType('receipt', 'html'), 'html')
  assert.equal(normalizePrintJobPayloadType('label', 'pdf_base64'), 'pdf_base64')
})
