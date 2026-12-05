import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeCallAgentDevices } from './callAgentDashboardStatus.js'

const now = Date.now()

test('reports connected when an active call agent has a recent heartbeat', () => {
  const summary = summarizeCallAgentDevices([{
    status: 'active',
    name: 'Kasa bilgisayarı',
    lastHeartbeatAt: new Date(now - 30_000),
    lastHeartbeatMeta: { version: '0.1.17' }
  }], now)

  assert.equal(summary.status, 'connected')
  assert.equal(summary.connectedDeviceCount, 1)
  assert.equal(summary.deviceName, 'Kasa bilgisayarı')
  assert.equal(summary.version, '0.1.17')
})

test('distinguishes unpaired and paired-but-not-yet-connected devices', () => {
  assert.equal(summarizeCallAgentDevices([], now).status, 'not_configured')
  assert.equal(summarizeCallAgentDevices([{ status: 'active', lastHeartbeatAt: null }], now).status, 'waiting')
})

test('reports offline after the heartbeat freshness window and ignores revoked devices', () => {
  const summary = summarizeCallAgentDevices([
    { status: 'active', lastHeartbeatAt: new Date(now - 120_000) },
    { status: 'revoked', lastHeartbeatAt: new Date(now - 5_000) }
  ], now)

  assert.equal(summary.status, 'offline')
  assert.equal(summary.activeDeviceCount, 1)
  assert.equal(summary.connectedDeviceCount, 0)
})
