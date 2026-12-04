/**
 * In-memory page lifecycle for one browser session: which pages are open, who opened them,
 * when each was last used, and which are parked for a human. Pure state with no Playwright
 * calls, so the recycling policy is unit-testable; `PlaywrightSession` performs the closes.
 */
import type { Page } from 'playwright-core';
/** A working page untouched for this long is recycled. */
export declare const IDLE_PAGE_MS: number;
/** A page parked for a human is kept at most this long. */
export declare const HELD_PAGE_TTL_MS: number;
/** At most this many pages stay parked; beyond it the oldest hold is dropped. */
export declare const MAX_HELD_PAGES = 3;
/** With no parked page, the browser shuts down after this long without activity. */
export declare const BROWSER_IDLE_CLOSE_MS: number;
export interface PageRecord {
    readonly page: Page;
    /** Name the model addresses this page by. */
    readonly name: string;
    /** Name of the page that opened this one; undefined for tabs the session or a human opened. */
    readonly openerName?: string;
    lastUsedAt: number;
    /** Start time of the hold while the page is parked for a human. */
    heldSince?: number;
}
export declare class PageRegistry {
    private readonly records;
    private readonly byPage;
    private readonly busy;
    get heldCount(): number;
    /** Latest last-used time across open pages; 0 when none is open. */
    get lastUsedAt(): number;
    get(name: string): PageRecord | undefined;
    recordFor(page: Page): PageRecord | undefined;
    names(): string[];
    /** Register `page` under `name`. A physical page keeps one name: a later explicit name replaces an auto one. */
    bind(name: string, page: Page, now: number, openerName?: string): PageRecord;
    touch(name: string, now: number): void;
    enter(page: Page): void;
    leave(page: Page): void;
    /** Park `name` for a human from `now`; returns the holds to drop so at most MAX_HELD_PAGES remain. */
    hold(name: string, now: number): readonly PageRecord[];
    /** The agent navigated `name`: the page is back at work. */
    unhold(name: string): void;
    /** Drop whatever name `page` was registered under. */
    forget(page: Page): void;
    clear(): void;
    /** Names to recycle at `now`: idle working pages, expired holds, and holds beyond MAX_HELD_PAGES. */
    expired(now: number): readonly string[];
    /** Holds beyond MAX_HELD_PAGES, oldest first, leaving out any that cannot be closed right now. */
    private surplusHolds;
    /** A page cannot be recycled while it or anything it opened runs a command, or while an opener up its chain is parked. */
    private pinned;
    private underHold;
    private subtreeBusy;
}
