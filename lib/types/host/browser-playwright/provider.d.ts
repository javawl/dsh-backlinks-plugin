/**
 * Playwright persistent-Chromium implementation of the browser automation seam.
 */
import type { BrowserContext } from 'playwright-core';
import type { BrowserAutomationProvider, BrowserCommand, BrowserResult, BrowserSession } from '../browser/index.ts';
export declare const PLAYWRIGHT_BROWSER_PROVIDER_ID = "playwright";
export declare const DEFAULT_SNAPSHOT_MAX_CHARS = 60000;
export interface ResolvedPlaywrightConfig {
    readonly userDataDir: string;
    /** Falls back to defaultScreenshotDir(). */
    readonly screenshotDir?: string;
    readonly headless: boolean;
    readonly channel: string;
    readonly defaultTimeoutMs: number;
    readonly launchArgs: readonly string[];
    readonly ignoreDefaultArgs: readonly string[];
    readonly windowPosition: string | undefined;
}
/** Where screenshots go unless configured: disposable evidence, so they belong in the harness cache. */
export declare function defaultScreenshotDir(): string;
export declare class PlaywrightSession implements BrowserSession {
    private readonly context;
    private readonly defaultTimeoutMs;
    private readonly defaultMaxChars;
    private readonly screenshotDir;
    private readonly now;
    private closed;
    private readonly registry;
    private readonly chains;
    private readonly watched;
    private legacyTail;
    private refSeq;
    private lastCommandAt;
    private sweeping;
    private readonly sweepTimer;
    constructor(context: BrowserContext, defaultTimeoutMs: number, defaultMaxChars: number, screenshotDir: string, now?: () => number);
    act(command: BrowserCommand, signal?: AbortSignal): Promise<BrowserResult>;
    /** Recycle pages nobody is using and shut the browser down once nothing needs it. Runs every minute; safe to call directly. */
    sweep(): Promise<void>;
    close(): Promise<void>;
    private chained;
    private execute;
    /** Navigate; reports `true` when the document arrived but did not reach its load state before the timeout. */
    private goto;
    private adopt;
    /** Popups (OAuth windows, target=_blank links, ads) join the registry as they open, parented to their opener. */
    private adoptPopup;
    private watch;
    /** Mark `ref` as just used, for the idle sweep. */
    private use;
    private requirePage;
    private resolveForNavigate;
    /** Close a page and every popup it opened (popups first), then forget them. */
    private recycle;
    private pageResult;
}
export declare class PlaywrightBrowserProvider implements BrowserAutomationProvider {
    private readonly config;
    readonly id = "playwright";
    constructor(config: ResolvedPlaywrightConfig);
    available(): boolean;
    open(signal?: AbortSignal): Promise<BrowserSession>;
}
