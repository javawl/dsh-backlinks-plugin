/**
 * In-memory page lifecycle for one browser session: which pages are open, who opened them,
 * when each was last used, and which are parked for a human. Pure state with no Playwright
 * calls, so the recycling policy is unit-testable; `PlaywrightSession` performs the closes.
 */

import type { Page } from 'playwright-core'

/** A working page untouched for this long is recycled. */
export const IDLE_PAGE_MS = 10 * 60_000
/** A page parked for a human is kept at most this long. */
export const HELD_PAGE_TTL_MS = 24 * 60 * 60_000
/** At most this many pages stay parked; beyond it the oldest hold is dropped. */
export const MAX_HELD_PAGES = 3
/** With no parked page, the browser shuts down after this long without activity. */
export const BROWSER_IDLE_CLOSE_MS = 30 * 60_000

export interface PageRecord {
  readonly page: Page
  /** Name the model addresses this page by. */
  readonly name: string
  /** Name of the page that opened this one; undefined for tabs the session or a human opened. */
  readonly openerName?: string
  lastUsedAt: number
  /** Start time of the hold while the page is parked for a human. */
  heldSince?: number
}

export class PageRegistry {
  private readonly records = new Map<string, PageRecord>()
  private readonly byPage = new WeakMap<Page, PageRecord>()
  private readonly busy = new WeakSet<Page>()

  get heldCount(): number {
    let count = 0
    for (const record of this.records.values()) if (record.heldSince !== undefined) count += 1
    return count
  }

  /** Latest last-used time across open pages; 0 when none is open. */
  get lastUsedAt(): number {
    let latest = 0
    for (const record of this.records.values()) latest = Math.max(latest, record.lastUsedAt)
    return latest
  }

  get(name: string): PageRecord | undefined {
    const record = this.records.get(name)
    if (record === undefined) return undefined
    if (!record.page.isClosed()) return record
    this.forget(record.page)
    return undefined
  }

  recordFor(page: Page): PageRecord | undefined {
    return this.byPage.get(page)
  }

  names(): string[] {
    return [...this.records.keys()]
  }

  /** Register `page` under `name`. A physical page keeps one name: a later explicit name replaces an auto one. */
  bind(name: string, page: Page, now: number, openerName?: string): PageRecord {
    const named = this.records.get(name)
    if (named !== undefined && named.page !== page) this.byPage.delete(named.page)
    const known = this.byPage.get(page)
    if (known !== undefined && known.name !== name) this.records.delete(known.name)
    const record: PageRecord = {
      page,
      name,
      lastUsedAt: now,
      ...(openerName === undefined ? {} : { openerName }),
      ...(known?.heldSince === undefined ? {} : { heldSince: known.heldSince }),
    }
    this.records.set(name, record)
    this.byPage.set(page, record)
    return record
  }

  touch(name: string, now: number): void {
    const record = this.get(name)
    if (record !== undefined) record.lastUsedAt = now
  }

  enter(page: Page): void {
    this.busy.add(page)
  }

  leave(page: Page): void {
    this.busy.delete(page)
  }

  /** Park `name` for a human from `now`; returns the holds to drop so at most MAX_HELD_PAGES remain. */
  hold(name: string, now: number): readonly PageRecord[] {
    const record = this.get(name)
    if (record === undefined) return []
    record.heldSince ??= now
    record.lastUsedAt = now
    return this.surplusHolds()
  }

  /** The agent navigated `name`: the page is back at work. */
  unhold(name: string): void {
    const record = this.get(name)
    if (record !== undefined) record.heldSince = undefined
  }

  /** Drop whatever name `page` was registered under. */
  forget(page: Page): void {
    const record = this.byPage.get(page)
    if (record === undefined) return
    if (this.records.get(record.name) === record) this.records.delete(record.name)
    this.byPage.delete(page)
  }

  clear(): void {
    this.records.clear()
  }

  /** Names to recycle at `now`: idle working pages, expired holds, and holds beyond MAX_HELD_PAGES. */
  expired(now: number): readonly string[] {
    const expired: string[] = []
    for (const record of this.records.values()) {
      if (this.pinned(record)) continue
      const limit = record.heldSince === undefined ? IDLE_PAGE_MS : HELD_PAGE_TTL_MS
      const since = record.heldSince ?? record.lastUsedAt
      if (now - since >= limit) expired.push(record.name)
    }
    return [...new Set([...expired, ...this.surplusHolds().map(record => record.name)])]
  }

  /** Holds beyond MAX_HELD_PAGES, oldest first, leaving out any that cannot be closed right now. */
  private surplusHolds(): readonly PageRecord[] {
    const openHolds = this.heldCount
    if (openHolds <= MAX_HELD_PAGES) return []
    return [...this.records.values()]
      .filter(record => record.heldSince !== undefined && !this.pinned(record))
      .sort((left, right) => (left.heldSince ?? 0) - (right.heldSince ?? 0))
      .slice(0, openHolds - MAX_HELD_PAGES)
  }

  /** A page cannot be recycled while it or anything it opened runs a command, or while an opener up its chain is parked. */
  private pinned(record: PageRecord): boolean {
    if (this.subtreeBusy(record)) return true
    return record.heldSince === undefined && this.underHold(record)
  }

  private underHold(record: PageRecord): boolean {
    const seen = new Set<PageRecord>()
    for (
      let current = record.openerName === undefined ? undefined : this.records.get(record.openerName);
      current !== undefined && !seen.has(current);
      current = current.openerName === undefined ? undefined : this.records.get(current.openerName)
    ) {
      seen.add(current)
      if (current.heldSince !== undefined) return true
    }
    return false
  }

  private subtreeBusy(record: PageRecord): boolean {
    if (this.busy.has(record.page)) return true
    return [...this.records.values()].some(child => child.openerName === record.name && this.subtreeBusy(child))
  }
}
