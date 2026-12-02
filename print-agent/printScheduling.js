export const getJobPollIntervalMs = (configuredInterval) => {
  const interval = Number(configuredInterval)
  if (!Number.isFinite(interval) || interval <= 0) return 500
  return Math.min(500, Math.max(100, interval))
}
