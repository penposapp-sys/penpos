const HEARTBEAT_FRESH_MS = 90_000

export const summarizeCallAgentDevices = (devices, now = Date.now()) => {
  const activeDevices = (Array.isArray(devices) ? devices : []).filter((device) => device?.status === 'active')
  const devicesWithHeartbeat = activeDevices
    .map((device) => ({ device, timestamp: new Date(device.lastHeartbeatAt || '').getTime() }))
    .filter((entry) => Number.isFinite(entry.timestamp))
    .sort((a, b) => b.timestamp - a.timestamp)
  const connectedDeviceCount = devicesWithHeartbeat.filter(
    ({ timestamp }) => now - timestamp < HEARTBEAT_FRESH_MS
  ).length
  const latestDevice = devicesWithHeartbeat[0]?.device || activeDevices[0] || null
  const status = connectedDeviceCount > 0
    ? 'connected'
    : activeDevices.length === 0
      ? 'not_configured'
      : devicesWithHeartbeat.length === 0
        ? 'waiting'
        : 'offline'

  return {
    status,
    activeDeviceCount: activeDevices.length,
    connectedDeviceCount,
    lastHeartbeatAt: latestDevice?.lastHeartbeatAt || null,
    deviceName: String(latestDevice?.name || ''),
    version: String(latestDevice?.lastHeartbeatMeta?.version || '')
  }
}
