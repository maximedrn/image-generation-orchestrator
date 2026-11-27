/** Values the probe endpoints report, shared by the response types. */
const HealthStatus = {
  live: "live",
  ready: "ready",
} as const;

/** Operator-facing readiness failure message. */
const HealthMessage = {
  noUsableEngine: "no inference engine supports image generation",
  probeTimedOut: "readiness probe timed out",
} as const;

/** Maximum time one readiness request may wait for dependencies. */
const HealthTiming = {
  readinessTimeoutMs: 3000,
} as const;

export { HealthMessage, HealthStatus, HealthTiming };
