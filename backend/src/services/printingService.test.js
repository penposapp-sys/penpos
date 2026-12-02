import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizePrintJobPayloadType } from './printingService.js'

test('label jobs use the PDF-rendered path instead of raw TSPL bitmaps', () => {
  assert.equal(normalizePrintJobPayloadType('label', 'raw'), 'html')
  assert.equal(normalizePrintJobPayloadType('label', 'pdf_base64'), 'pdf_base64')
})

test('raw receipt jobs remain raw', () => {
  assert.equal(normalizePrintJobPayloadType('receipt', 'raw'), 'raw')
})
