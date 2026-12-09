import type { BacklinkBatchSourceProvider, BacklinkHeartbeat } from '../../src/host/backlinks/types.ts'
import { BacklinksError } from '../../src/host/backlinks/types.ts'

export interface TrackedLeaseSnapshot {
  readonly leaseId: number
  readonly batchId: number
  readonly itemCount: number
  readonly claimedAt: string
  readonly lastHeartbeatAt: string
  readonly leaseExpiresAt: string
  readonly heartbeatCount: number
  readonly lastError: string | null
}

export interface LeaseKeeperOptions {
  /** Automatic heartbeat interval in ms (default: 25s). */
  readonly intervalMs?: number
  /** Maximum idle window without any agent tool activity before stopping auto-renewal (default: 45m). */
  readonly maxIdleMs?: number
  readonly now?: () => number
}

interface ActiveLeaseEntry {
  readonly leaseId: number
  readonly batchId: number
  readonly itemCount: number
  readonly claimedAtMs: number
  lastHeartbeatAtMs: number
  lastActivityAtMs: number
  leaseExpiresAt: string
  heartbeatCount: number
  lastError: string | null
  inFlight: boolean
  timer: ReturnType<typeof setInterval>
}

export class LeaseKeeper {
  private readonly entries = new Map<number, ActiveLeaseEntry>()
  private readonly intervalMs: number
  private readonly maxIdleMs: number
  private readonly now: () => number

  constructor(
    private readonly resolveProvider: () => BacklinkBatchSourceProvider,
    options: LeaseKeeperOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 25_000
    this.maxIdleMs = options.maxIdleMs ?? 45 * 60_000
    this.now = options.now ?? Date.now
  }

  track(params: { leaseId: number; batchId: number; itemCount: number; leaseExpiresAt: string }): void {
    this.untrack(params.leaseId)
    const nowMs = this.now()
    const timer = setInterval(() => {
      void this.tick(params.leaseId)
    }, this.intervalMs)
    timer.unref?.()

    this.entries.set(params.leaseId, {
      leaseId: params.leaseId,
      batchId: params.batchId,
      itemCount: params.itemCount,
      claimedAtMs: nowMs,
      lastHeartbeatAtMs: nowMs,
      lastActivityAtMs: nowMs,
      leaseExpiresAt: params.leaseExpiresAt,
      heartbeatCount: 0,
      lastError: null,
      inFlight: false,
      timer,
    })
  }

  touchActivity(leaseId?: number): void {
    const nowMs = this.now()
    if (leaseId !== undefined) {
      const entry = this.entries.get(leaseId)
      if (entry) entry.lastActivityAtMs = nowMs
      return
    }
    for (const entry of this.entries.values()) {
      entry.lastActivityAtMs = nowMs
    }
  }

  recordManualHeartbeat(heartbeat: BacklinkHeartbeat): void {
    const entry = this.entries.get(heartbeat.leaseId)
    if (!entry) return
    const nowMs = this.now()
    entry.lastHeartbeatAtMs = nowMs
    entry.lastActivityAtMs = nowMs
    entry.leaseExpiresAt = heartbeat.leaseExpiresAt
    entry.heartbeatCount += 1
    entry.lastError = null
  }

  untrack(leaseId: number): boolean {
    const existing = this.entries.get(leaseId)
    if (!existing) return false
    clearInterval(existing.timer)
    this.entries.delete(leaseId)
    return true
  }

  stopAll(): void {
    for (const entry of this.entries.values()) {
      clearInterval(entry.timer)
    }
    this.entries.clear()
  }

  listActive(): readonly TrackedLeaseSnapshot[] {
    return [...this.entries.values()].map(entry => ({
      leaseId: entry.leaseId,
      batchId: entry.batchId,
      itemCount: entry.itemCount,
      claimedAt: new Date(entry.claimedAtMs).toISOString(),
      lastHeartbeatAt: new Date(entry.lastHeartbeatAtMs).toISOString(),
      leaseExpiresAt: entry.leaseExpiresAt,
      heartbeatCount: entry.heartbeatCount,
      lastError: entry.lastError,
    }))
  }

  private async tick(leaseId: number): Promise<void> {
    const entry = this.entries.get(leaseId)
    if (!entry || entry.inFlight) return
    const nowMs = this.now()
    if (nowMs - entry.lastActivityAtMs > this.maxIdleMs) {
      this.untrack(leaseId)
      return
    }

    entry.inFlight = true
    try {
      const provider = this.resolveProvider()
      if (!provider.available()) return
      const renewed = await provider.heartbeat(leaseId)
      entry.lastHeartbeatAtMs = this.now()
      entry.leaseExpiresAt = renewed.leaseExpiresAt
      entry.heartbeatCount += 1
      entry.lastError = null
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      entry.lastError = message
      if (
        error instanceof BacklinksError
        && (error.code === 'BACKLINKS_NOT_FOUND'
          || error.code === 'BACKLINKS_CONFLICT'
          || error.code === 'BACKLINKS_INVALID_REQUEST')
      ) {
        // Lease was already released, expired, or superseded on the backend.
        this.untrack(leaseId)
      }
    } finally {
      entry.inFlight = false
    }
  }
}
