import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePrintJobPayloadType } from './printingService.js'

test('raw payload types remain raw', () => {
  assert.equal(normalizePrintJobPayloadType('raw'), 'raw')
})

test('explicit PDF payloads remain PDFs', () => {
  assert.equal(normalizePrintJobPayloadType('pdf_base64'), 'pdf_base64')
})
