import assert from 'node:assert/strict'
import test from 'node:test'
import { getJobPollIntervalMs } from './printScheduling.js'

test('caps the configured job polling delay at half a second', () => {
  assert.equal(getJobPollIntervalMs(1500), 500)
  assert.equal(getJobPollIntervalMs(5000), 500)
})

test('uses a bounded default and rejects invalid intervals', () => {
  assert.equal(getJobPollIntervalMs(undefined), 500)
  assert.equal(getJobPollIntervalMs(Number.NaN), 500)
  assert.equal(getJobPollIntervalMs(20), 100)
})
