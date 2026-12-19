/**
 * Playwright persistent-Chromium implementation of the browser automation seam.
 */

import { dshCachePath } from '@deepseek-ai/dsh-home-paths'
import { chromium, errors as playwrightErrors } from 'playwright-core'
import type { BrowserContext, Frame, Locator, Page } from 'playwright-core'
import { assertNever, classifyRelLinkType } from '../../shared/backlinks-types.ts'
import type {
  BrowserAutomationProvider,
  BrowserCommand,
  BrowserNavigateCommand,
  BrowserResult,
  BrowserSession,
  InspectedLinkMatch,
} from '../browser/index.ts'
import { BrowserError } from '../browser/index.ts'
import { parseControlReport, renderPageControls, VISIBLE_CONTROLS_SCRIPT } from './interactive.ts'
import { BROWSER_IDLE_CLOSE_MS, MAX_HELD_PAGES, PageRegistry } from './page-registry.ts'
import { pruneScreenshots, saveScreenshot } from './screenshots.ts'

export const PLAYWRIGHT_BROWSER_PROVIDER_ID = 'playwright'
export const DEFAULT_SNAPSHOT_MAX_CHARS = 60_000
const SWEEP_INTERVAL_MS = 60_000
/** Read budget for a page that is still loading when its navigation timed out. */
const LOADING_READ_TIMEOUT_MS = 2_000

export interface ResolvedPlaywrightConfig {
  readonly userDataDir: string
  /** Falls back to defaultScreenshotDir(). */
  readonly screenshotDir?: string
  readonly headless: boolean
  readonly channel: string
  readonly defaultTimeoutMs: number
  readonly launchArgs: readonly string[]
  readonly ignoreDefaultArgs: readonly string[]
  readonly windowPosition: string | undefined
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`browser-playwright: ${name} must be a positive integer, got ${value}`)
  }
}

function truncate(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: text.slice(0, maxChars), truncated: true }
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => { resolve(fallback) }, timeoutMs)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      },
    )
  })
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof playwrightErrors.TimeoutError
}

function extractNormalizedHost(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(/^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`)
    return parsed.hostname.toLowerCase().replace(/^www\./u, '')
  } catch {
    return ''
  }
}

/** Where screenshots go unless configured: disposable evidence, so they belong in the harness cache. */
export function defaultScreenshotDir(): string {
  return dshCachePath('backlink-browser', 'screenshots')
}

type Addressing =
  | { mode: 'css'; frames: readonly string[]; value: string }
  | { mode: 'role'; frames: readonly string[]; value: string; name?: string }
  | { mode: 'label' | 'placeholder' | 'text'; frames: readonly string[]; value: string }
  | { mode: 'xy'; frames: readonly string[]; x: number; y: number }

function parseSelector(raw: string): Addressing {
  let rest = raw
  const frames: string[] = []
  while (true) {
    const frame = /^frame\((.+)\)>>/u.exec(rest)
    if (frame === null) break
    frames.push(frame[1] as string)
    rest = rest.slice(frame[0].length)
  }
  const prefixed = /^(role|label|placeholder|text|xy):(.*)$/su.exec(rest)
  if (prefixed === null) return { mode: 'css', frames, value: rest }
  const kind = prefixed[1] as string
  const body = prefixed[2] as string
  if (kind === 'xy') {
    const xy = /^(\d+),(\d+)$/u.exec(body)
    if (xy === null) {
      throw new BrowserError(`browser xy selector must be xy:<x>,<y> with non-negative integers, got "${raw}"`, 'BROWSER_ACTION_FAILED')
    }
    return { mode: 'xy', frames, x: Number(xy[1]), y: Number(xy[2]) }
  }
  if (kind === 'role') {
    const split = body.indexOf('|')
    if (split < 0) return { mode: 'role', frames, value: body }
    const role = body.slice(0, split)
    const name = body.slice(split + 1)
    if (role.length === 0 || name.length === 0) {
      throw new BrowserError(`browser role selector must be role:<role>|<name> with both non-empty, got "${raw}"`, 'BROWSER_ACTION_FAILED')
    }
    return { mode: 'role', frames, value: role, name }
  }
  if (body.length === 0) {
    throw new BrowserError(`browser ${kind} selector must be ${kind}:<text> with non-empty text`, 'BROWSER_ACTION_FAILED')
  }
  return { mode: kind as 'label' | 'placeholder' | 'text', frames, value: body }
}

function buildLocator(page: Page, addressing: Addressing): Locator | undefined {
  if (addressing.mode === 'xy') return undefined
  let root: Locator | { getByRole: Locator['getByRole']; getByLabel: Locator['getByLabel']; getByPlaceholder: Locator['getByPlaceholder']; getByText: Locator['getByText']; locator: Locator['locator'] } = page
  for (const frame of addressing.frames) {
    root = (root as Page).frameLocator(frame)
  }
  switch (addressing.mode) {
    case 'css':
      return (root as Page).locator(addressing.value)
    case 'role':
      return (root as Page).getByRole(addressing.value as never,
        ...(addressing.name === undefined ? [] : [{ name: addressing.name }]))
    case 'label':
      return (root as Page).getByLabel(addressing.value)
    case 'placeholder':
      return (root as Page).getByPlaceholder(addressing.value)
    case 'text':
      return (root as Page).getByText(addressing.value)
    default:
      return assertNever(addressing, 'unhandled selector addressing')
  }
}

function elementLocator(page: Page, addressing: Addressing): Locator {
  const locator = buildLocator(page, addressing)
  if (locator === undefined) {
    throw new BrowserError('browser xy addressing supports click only', 'BROWSER_ACTION_FAILED')
  }
  return locator
}

function throwIfAborted(signal: AbortSignal | undefined, commandKind: string): void {
  if (signal?.aborted) {
    throw new BrowserError(`browser ${commandKind} aborted`, 'BROWSER_ABORTED')
  }
}

export class PlaywrightSession implements BrowserSession {
  private closed = false
  private readonly registry = new PageRegistry()
  private readonly chains = new Map<string, Promise<unknown>>()
  private readonly watched = new WeakSet<Page>()
  private legacyTail: Promise<unknown> = Promise.resolve()
  private refSeq = 0
  private lastCommandAt: number
  private sweeping = false
  private readonly sweepTimer: NodeJS.Timeout

  constructor(
    private readonly context: BrowserContext,
    private readonly defaultTimeoutMs: number,
    private readonly defaultMaxChars: number,
    private readonly screenshotDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.lastCommandAt = now()
    this.sweepTimer = setInterval(() => {
      this.sweep().catch(() => undefined)
    }, SWEEP_INTERVAL_MS)
    // The sweep must not keep the host process alive on its own.
    this.sweepTimer.unref()
    this.context.on('close', () => {
      this.closed = true
      clearInterval(this.sweepTimer)
    })
    this.context.on('page', (page) => {
      void this.adoptPopup(page)
    })
    for (const existing of this.context.pages()) {
      this.adopt(existing)
    }
  }

  async act(command: BrowserCommand, signal?: AbortSignal): Promise<BrowserResult> {
    throwIfAborted(signal, command.kind)
    if (this.closed) {
      throw new BrowserError('browser session is closed', 'BROWSER_SESSION_CLOSED')
    }
    this.lastCommandAt = this.now()
    return await (command.page === undefined
      ? this.chained(this.legacyTail, (tail) => { this.legacyTail = tail }, command, signal)
      : this.chained(
        this.chains.get(command.page) ?? Promise.resolve(),
        (tail) => { this.chains.set(command.page as string, tail) },
        command,
        signal,
      ))
  }

  /** Recycle pages nobody is using and shut the browser down once nothing needs it. Runs every minute; safe to call directly. */
  async sweep(): Promise<void> {
    if (this.closed || this.sweeping) return
    this.sweeping = true
    try {
      const now = this.now()
      for (const name of this.registry.expired(now)) {
        // A command may have picked the page up again while earlier pages were closing.
        if (this.registry.expired(this.now()).includes(name)) await this.recycle(name)
      }
      const idleSince = Math.max(this.lastCommandAt, this.registry.lastUsedAt)
      if (!this.closed && this.registry.heldCount === 0 && now - idleSince >= BROWSER_IDLE_CLOSE_MS) {
        await this.close()
      }
    } finally {
      this.sweeping = false
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearInterval(this.sweepTimer)
    try {
      await this.context.close()
    } catch {
      // swallow: closing an already-dead browser
    }
    this.registry.clear()
  }

  private chained(
    previous: Promise<unknown>,
    store: (tail: Promise<unknown>) => void,
    command: BrowserCommand,
    signal?: AbortSignal,
  ): Promise<BrowserResult> {
    const next = previous.then(() => this.execute(command, signal))
    store(next.catch(() => undefined))
    return next
  }

  private async execute(command: BrowserCommand, signal?: AbortSignal): Promise<BrowserResult> {
    throwIfAborted(signal, command.kind)
    let target: { page: Page; ref: string } | undefined
    // Every command resolves its page through track(), so a failure can be blamed on that page rather than the browser.
    const track = (found: { page: Page; ref: string }): { page: Page; ref: string } => {
      this.registry.enter(found.page)
      target = found
      return found
    }
    try {
      switch (command.kind) {
        case 'navigate': {
          const { page, ref } = track(await this.resolveForNavigate(command.page))
          const stillLoading = await this.goto(page, command)
          return await this.pageResult(page, ref, command.maxChars ?? this.defaultMaxChars, undefined, stillLoading)
        }
        case 'snapshot': {
          const { page, ref } = track(await this.requirePage(command.page))
          const maxChars = command.maxChars ?? this.defaultMaxChars
          if (command.format === 'aria') {
            const tree = await page.locator(command.selector ?? 'body').ariaSnapshot()
            const { text, truncated } = truncate(tree, maxChars)
            return { kind: 'page', page: ref, url: page.url(), title: await page.title(), text, truncated }
          }
          if (command.format === 'interactive') {
            const report = parseControlReport(await page.evaluate<unknown>(VISIBLE_CONTROLS_SCRIPT))
            const title = await page.title()
            const { text, truncated } = truncate(renderPageControls(title, report), maxChars)
            return { kind: 'page', page: ref, url: page.url(), title, text, truncated: truncated || report.truncated }
          }
          return await this.pageResult(page, ref, maxChars, command.selector)
        }
        case 'inspectLinks': {
          const { page, ref } = track(await this.requirePage(command.page))
          const targetHost = extractNormalizedHost(command.targetUrl)
          if (!targetHost) {
            throw new BrowserError(`invalid targetUrl for inspectLinks: ${command.targetUrl}`, 'BROWSER_ACTION_FAILED')
          }
          const matches: InspectedLinkMatch[] = []
          const seen = new Set<string>()
          for (const frame of page.frames()) {
            let found: Array<{ href: string; text: string; rel: string }> = []
            try {
              found = await frame.evaluate((hostToMatch: string) => {
                const normalize = (h: string) => h.trim().toLowerCase().replace(/^www\./u, '')
                const out: Array<{ href: string; text: string; rel: string }> = []
                for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
                  const href = (anchor as HTMLAnchorElement).href || anchor.getAttribute('href') || ''
                  if (!href) continue
                  try {
                    const parsed = new URL(href, document.baseURI)
                    const h = normalize(parsed.hostname)
                    if (h === hostToMatch || h.endsWith(`.${hostToMatch}`)) {
                      out.push({
                        href: parsed.toString(),
                        text: (anchor.textContent ?? '').replace(/\s+/gu, ' ').trim().slice(0, 160),
                        rel: (anchor.getAttribute('rel') ?? '').trim(),
                      })
                    }
                  } catch {
                    // ignore malformed href
                  }
                }
                return out
              }, targetHost)
            } catch {
              // ignore cross-origin or detached frames
            }
            for (const entry of found) {
              const key = `${entry.href}|${entry.rel}|${entry.text}`
              if (seen.has(key)) continue
              seen.add(key)
              matches.push({
                href: entry.href,
                text: entry.text,
                rel: entry.rel,
                linkType: classifyRelLinkType(entry.rel),
              })
            }
          }
          return {
            kind: 'links',
            page: ref,
            url: page.url(),
            targetHost,
            matches,
          }
        }
        case 'click': {
          const { page } = track(await this.requirePage(command.page))
          const addressing = parseSelector(command.selector)
          if (addressing.mode === 'xy') {
            await page.mouse.click(addressing.x, addressing.y)
            return { kind: 'acked' }
          }
          await buildLocator(page, addressing)?.click({ timeout: this.defaultTimeoutMs })
          return { kind: 'acked' }
        }
        case 'fill': {
          const { page } = track(await this.requirePage(command.page))
          const locator = elementLocator(page, parseSelector(command.selector))
          await locator.fill(command.value, { timeout: this.defaultTimeoutMs })
          return { kind: 'acked' }
        }
        case 'select': {
          const { page } = track(await this.requirePage(command.page))
          const locator = elementLocator(page, parseSelector(command.selector))
          await locator.selectOption(command.value, { timeout: this.defaultTimeoutMs })
          return { kind: 'acked' }
        }
        case 'press': {
          const { page } = track(await this.requirePage(command.page))
          await page.keyboard.press(command.key)
          return { kind: 'acked' }
        }
        case 'upload': {
          const { page } = track(await this.requirePage(command.page))
          const locator = elementLocator(page, parseSelector(command.selector))
          await locator.setInputFiles([...command.files], { timeout: this.defaultTimeoutMs })
          return { kind: 'acked' }
        }
        case 'screenshot': {
          const { page } = track(await this.requirePage(command.page))
          const png = await page.screenshot({ type: 'png', timeout: this.defaultTimeoutMs })
          return { kind: 'screenshot', ...(await saveScreenshot(this.screenshotDir, png, this.now())) }
        }
        case 'waitFor': {
          if (command.selector === undefined && command.url === undefined) {
            throw new BrowserError('waitFor requires a selector or a url', 'BROWSER_ACTION_FAILED')
          }
          const { page } = track(await this.requirePage(command.page))
          const timeout = command.timeoutMs ?? this.defaultTimeoutMs
          if (command.selector !== undefined) {
            const locator = elementLocator(page, parseSelector(command.selector))
            await locator.waitFor({ state: 'visible', timeout })
          } else {
            await page.waitForURL(command.url as string, { timeout })
          }
          return { kind: 'acked' }
        }
        case 'bringToFront': {
          const { page, ref } = track(await this.requirePage(command.page))
          await page.bringToFront()
          const evicted = this.registry.hold(ref, this.now())
          const closed = evicted.map(record => `"${record.name}" (${record.page.url()})`)
          for (const record of evicted) await this.recycle(record.name)
          return closed.length === 0
            ? { kind: 'acked' }
            : {
              kind: 'acked',
              notice: `at most ${MAX_HELD_PAGES} pages stay parked; closed ${closed.join(', ')}`,
            }
        }
        case 'closePage': {
          const { ref } = track(await this.requirePage(command.page))
          await this.recycle(ref)
          return { kind: 'acked' }
        }
        default:
          return assertNever(command, 'unhandled browser command kind')
      }
    } catch (error) {
      if (error instanceof BrowserError) throw error
      const detail = error instanceof Error ? error.message : String(error)
      if (this.closed) {
        throw new BrowserError(`browser session closed during ${command.kind}: ${detail}`, 'BROWSER_SESSION_CLOSED', { cause: error })
      }
      if (target !== undefined && target.page.isClosed()) {
        // One page going away says nothing about the browser; naming it here keeps the runtime from discarding the session.
        throw new BrowserError(`browser page "${target.ref}" was closed during ${command.kind}; navigate again to reopen it`, 'BROWSER_ACTION_FAILED', { cause: error })
      }
      throw new BrowserError(`playwright ${command.kind} failed: ${detail}`, 'BROWSER_ACTION_FAILED', { cause: error })
    } finally {
      if (target !== undefined) this.registry.leave(target.page)
    }
  }

  /** Navigate; reports `true` when the document arrived but did not reach its load state before the timeout. */
  private async goto(page: Page, command: BrowserNavigateCommand): Promise<boolean> {
    let committed = false
    const onNavigated = (frame: Frame): void => {
      if (frame === page.mainFrame()) committed = true
    }
    page.on('framenavigated', onNavigated)
    try {
      await page.goto(command.url, {
        timeout: this.defaultTimeoutMs,
        waitUntil: command.waitUntil ?? 'domcontentloaded',
      })
      return false
    } catch (error) {
      // A timeout before the document arrives is a real failure; after it the page is usable as it is.
      if (!committed || !isTimeoutError(error) || page.isClosed()) throw error
      return true
    } finally {
      page.off('framenavigated', onNavigated)
    }
  }

  private adopt(page: Page, name?: string, openerName?: string): string {
    const known = this.registry.recordFor(page)
    if (known !== undefined && (name === undefined || known.name === name)) return known.name
    if (known !== undefined) this.chains.delete(known.name)
    const ref = name ?? `p${++this.refSeq}`
    this.registry.bind(ref, page, this.now(), openerName ?? known?.openerName)
    this.watch(page)
    return ref
  }

  /** Popups (OAuth windows, target=_blank links, ads) join the registry as they open, parented to their opener. */
  private async adoptPopup(page: Page): Promise<void> {
    const opener = await page.opener().catch(() => null)
    if (page.isClosed() || this.closed) return
    const openerName = opener === null ? undefined : this.registry.recordFor(opener)?.name
    this.adopt(page, undefined, openerName)
  }

  private watch(page: Page): void {
    if (this.watched.has(page)) return
    this.watched.add(page)
    page.on('close', () => {
      const name = this.registry.recordFor(page)?.name
      this.registry.forget(page)
      if (name !== undefined) this.chains.delete(name)
    })
    page.on('framenavigated', (frame: Frame) => {
      // A tab the human navigates by hand counts as in use even though no command addresses it.
      const name = this.registry.recordFor(page)?.name
      if (frame === page.mainFrame() && name !== undefined) this.registry.touch(name, this.now())
    })
  }

  /** Mark `ref` as just used, for the idle sweep. */
  private use(ref: string): string {
    this.registry.touch(ref, this.now())
    return ref
  }

  private async requirePage(ref: string | undefined, skipHeld = false): Promise<{ page: Page; ref: string }> {
    if (ref === undefined) {
      // Page-less commands address the newest tab, which is how the skill follows OAuth popups.
      const open = this.context.pages().filter(page => !page.isClosed())
      const candidates = skipHeld
        ? open.filter(page => this.registry.recordFor(page)?.heldSince === undefined)
        : open
      const last = candidates[candidates.length - 1]
      if (last) {
        const known = this.registry.recordFor(last)
        const found = known === undefined ? this.adopt(last) : known.name
        return { page: last, ref: this.use(found) }
      }
      const page = await this.context.newPage()
      return { page, ref: this.use(this.adopt(page)) }
    }
    const record = this.registry.get(ref)
    if (record === undefined) {
      throw new BrowserError(`browser page "${ref}" is not open`, 'BROWSER_ACTION_FAILED')
    }
    return { page: record.page, ref: this.use(ref) }
  }

  private async resolveForNavigate(ref: string | undefined): Promise<{ page: Page; ref: string }> {
    if (ref !== undefined) {
      const existing = this.registry.get(ref)
      if (existing !== undefined) {
        // Navigating takes the page back from a human it was parked for.
        this.registry.unhold(ref)
        return { page: existing.page, ref: this.use(ref) }
      }
      const page = await this.context.newPage()
      return { page, ref: this.use(this.adopt(page, ref)) }
    }
    // Without a name, never take a parked page away from the human it waits for.
    return await this.requirePage(undefined, true)
  }

  /** Close a page and every popup it opened (popups first), then forget them. */
  private async recycle(name: string): Promise<void> {
    const record = this.registry.get(name)
    if (record === undefined) return
    const popups = this.registry.names().filter((other) => this.registry.get(other)?.openerName === name)
    for (const popup of popups) await this.recycle(popup)
    await record.page.close({ runBeforeUnload: false }).catch(() => undefined)
    this.registry.forget(record.page)
  }

  private async pageResult(
    page: Page,
    ref: string,
    maxChars: number,
    selector?: string,
    stillLoading = false,
  ): Promise<BrowserResult> {
    const url = page.url()
    const body = page.locator(selector ?? 'body')
    let title: string
    let rawText: string
    if (stillLoading) {
      // Still loading: report what is there now instead of stacking further timeouts.
      title = await withTimeout(page.title(), LOADING_READ_TIMEOUT_MS, '')
      rawText = await body.innerText({ timeout: LOADING_READ_TIMEOUT_MS }).catch(() => '')
    } else {
      [title, rawText] = await Promise.all([page.title(), body.innerText()])
    }
    const { text, truncated } = truncate(rawText, maxChars)
    return {
      kind: 'page',
      page: ref,
      url,
      title,
      text,
      truncated,
      ...(stillLoading ? { stillLoading: true } : {}),
    }
  }
}

export class PlaywrightBrowserProvider implements BrowserAutomationProvider {
  readonly id = PLAYWRIGHT_BROWSER_PROVIDER_ID

  constructor(private readonly config: ResolvedPlaywrightConfig) {}

  available(): boolean {
    return true
  }

  async open(signal?: AbortSignal): Promise<BrowserSession> {
    throwIfAborted(signal, 'launch')
    assertPositiveInteger('defaultTimeoutMs', this.config.defaultTimeoutMs)
    const screenshotDir = this.config.screenshotDir ?? defaultScreenshotDir()
    await pruneScreenshots(screenshotDir).catch(() => undefined)
    let context: BrowserContext
    try {
      context = await chromium.launchPersistentContext(this.config.userDataDir, {
        headless: this.config.headless,
        timeout: this.config.defaultTimeoutMs,
        ...(this.config.channel.length > 0 ? { channel: this.config.channel } : {}),
        ...(this.config.ignoreDefaultArgs.length > 0
          ? { ignoreDefaultArgs: [...this.config.ignoreDefaultArgs] }
          : {}),
        args: [
          ...(this.config.windowPosition === undefined
            ? []
            : [`--window-position=${this.config.windowPosition}`]),
          ...this.config.launchArgs,
        ],
      })
    } catch (error) {
      throw new BrowserError(
        `failed to launch the persistent browser profile at ${this.config.userDataDir}: ${String(error instanceof Error ? error.message : error)}`,
        'BROWSER_LAUNCH_FAILED',
        { cause: error },
      )
    }
    return new PlaywrightSession(
      context,
      this.config.defaultTimeoutMs,
      DEFAULT_SNAPSHOT_MAX_CHARS,
      screenshotDir,
    )
  }
}
