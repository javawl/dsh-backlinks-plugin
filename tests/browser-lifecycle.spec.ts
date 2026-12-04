import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { errors as playwrightErrors } from 'playwright-core'
import type { BrowserContext, BrowserCommand, Page } from 'playwright-core'
import BrowserRuntime, { BrowserError, type BrowserSession } from '../src/host/browser/index.ts'
import { PlaywrightSession } from '../src/host/browser-playwright/provider.ts'
import {
  BROWSER_IDLE_CLOSE_MS,
  HELD_PAGE_TTL_MS,
  IDLE_PAGE_MS,
  MAX_HELD_PAGES,
  PageRegistry,
} from '../src/host/browser-playwright/page-registry.ts'
import {
  pngDimensions,
  pruneScreenshots,
  SCREENSHOT_MAX_AGE_MS,
  saveScreenshot,
} from '../src/host/browser-playwright/screenshots.ts'
import { formatBrowserOutput } from '../src/host/tool-browser/index.ts'

const T0 = 1_700_000_000_000
const MINUTE = 60_000
const SETTLE = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

/** A 1x1 transparent PNG with its IHDR patched to 640x360; the CRC is irrelevant to the header reader. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
PNG.writeUInt32BE(640, 16)
PNG.writeUInt32BE(360, 20)

class FakePage extends EventEmitter {
  currentUrl = 'about:blank'
  broughtToFront = false
  gotoWaitUntil: string | undefined
  /** Replaces the instant default navigation, for example to reject with a timeout. */
  gotoHook: ((url: string) => Promise<void>) | undefined
  /** Awaited before the page actually closes, to hold the sweep in the middle of its round. */
  closeHook: (() => Promise<void>) | undefined
  closedState = false
  readonly frame = {}

  constructor(readonly owner: FakeContext, readonly openerPage: FakePage | null = null) {
    super()
  }

  isClosed(): boolean {
    return this.closedState
  }

  url(): string {
    return this.currentUrl
  }

  async title(): Promise<string> {
    return `title of ${this.currentUrl}`
  }

  async opener(): Promise<FakePage | null> {
    return this.openerPage
  }

  async bringToFront(): Promise<void> {
    this.broughtToFront = true
  }

  mainFrame(): object {
    return this.frame
  }

  async goto(target: string, options: { waitUntil?: string }): Promise<void> {
    this.gotoWaitUntil = options.waitUntil
    if (this.gotoHook !== undefined) {
      await this.gotoHook(target)
      return
    }
    this.emit('framenavigated', this.frame)
    this.currentUrl = target
  }

  locator(): { innerText: () => Promise<string> } {
    return { innerText: async () => `text of ${this.currentUrl}` }
  }

  async screenshot(): Promise<Buffer> {
    return PNG
  }

  async close(): Promise<void> {
    if (this.closedState) return
    this.closedState = true
    await this.closeHook?.()
    this.owner.open = this.owner.open.filter(page => page !== this)
    this.emit('close')
  }
}

class FakeContext extends EventEmitter {
  open: FakePage[] = []
  closedState = false

  pages(): FakePage[] {
    return [...this.open]
  }

  async newPage(): Promise<FakePage> {
    return this.openPage(null)
  }

  openPage(opener: FakePage | null): FakePage {
    const page = new FakePage(this, opener)
    this.open.push(page)
    this.emit('page', page)
    return page
  }

  async close(): Promise<void> {
    this.closedState = true
    for (const page of this.open) page.closedState = true
    this.open = []
    this.emit('close')
  }
}

describe('PageRegistry recycling policy', () => {
  const page = (): Page => ({ isClosed: () => false }) as unknown as Page

  it('recycles a working page after ten idle minutes and keeps one that was touched', () => {
    const registry = new PageRegistry()
    registry.bind('p1', page(), T0)
    registry.bind('p2', page(), T0)
    registry.touch('p2', T0 + IDLE_PAGE_MS - 1)
    expect(registry.expired(T0 + IDLE_PAGE_MS - 1)).toEqual([])
    expect(registry.expired(T0 + IDLE_PAGE_MS)).toEqual(['p1'])
  })

  it('keeps a parked page for a day, and the popups it opened with it', () => {
    const registry = new PageRegistry()
    registry.bind('p1', page(), T0)
    registry.bind('p2', page(), T0, 'p1')
    registry.bind('p3', page(), T0)
    expect(registry.hold('p1', T0 + MINUTE)).toEqual([])
    expect(registry.expired(T0 + MINUTE + IDLE_PAGE_MS)).toEqual(['p3'])
    // Just short of 24 hours only the working page is gone; the hold and its popup remain.
    expect(registry.expired(T0 + MINUTE + HELD_PAGE_TTL_MS - 1)).toEqual(['p3'])
    expect(registry.expired(T0 + MINUTE + HELD_PAGE_TTL_MS)).toEqual(['p1', 'p3'])
  })

  it('recycles a popup of a working page by its own idle time', () => {
    const registry = new PageRegistry()
    registry.bind('p1', page(), T0)
    registry.bind('p2', page(), T0, 'p1')
    registry.touch('p1', T0 + 5 * MINUTE)
    expect(registry.expired(T0 + IDLE_PAGE_MS)).toEqual(['p2'])
  })

  it('drops the oldest hold beyond the parking limit', () => {
    const registry = new PageRegistry()
    for (const name of ['p1', 'p2', 'p3']) registry.bind(name, page(), T0)
    expect(registry.hold('p1', T0)).toEqual([])
    expect(registry.hold('p2', T0 + 1)).toEqual([])
    expect(registry.hold('p3', T0 + 2)).toEqual([])
    registry.bind('p4', page(), T0 + 3)
    // The registry only names the surplus hold; the session closes it and reports it forgotten.
    const evicted = registry.hold('p4', T0 + 4)
    expect(evicted.map(record => record.name)).toEqual(['p1'])
    for (const record of evicted) registry.forget(record.page)
    expect(registry.heldCount).toBe(MAX_HELD_PAGES)
  })

  it('never recycles a page that runs a command, nor the page that opened it', () => {
    const registry = new PageRegistry()
    const popup = page()
    registry.bind('p1', page(), T0)
    registry.bind('p2', popup, T0, 'p1')
    registry.enter(popup)
    expect(registry.expired(T0 + IDLE_PAGE_MS)).toEqual([])
    registry.leave(popup)
    expect(registry.expired(T0 + IDLE_PAGE_MS).sort()).toEqual(['p1', 'p2'])
  })

  it('forgets a closed page and lets an explicit name replace an auto one', () => {
    const registry = new PageRegistry()
    const tab = page()
    registry.bind('p3', tab, T0)
    registry.bind('group-a', tab, T0 + MINUTE)
    expect(registry.names()).toEqual(['group-a'])
    expect(registry.recordFor(tab)?.name).toBe('group-a')
    registry.bind('p9', { isClosed: () => true } as unknown as Page, T0)
    expect(registry.get('p9')).toBeUndefined()
    expect(registry.names()).toEqual(['group-a'])
    expect(registry.lastUsedAt).toBe(T0 + MINUTE)
  })
})

describe('PlaywrightSession lifecycle', () => {
  let dir: string
  let context: FakeContext
  let clock: { now: number }
  let session: PlaywrightSession | undefined

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'backlinks-browser-'))
    context = new FakeContext()
    clock = { now: T0 }
    session = undefined
  })

  afterEach(async () => {
    await session?.close()
    await rm(dir, { recursive: true, force: true })
  })

  const launch = (): PlaywrightSession => {
    session = new PlaywrightSession(context as unknown as BrowserContext, 8_000, 60_000, dir, () => clock.now)
    return session
  }

  const navigate = (name: string, host = name): Promise<unknown> =>
    session!.act({ kind: 'navigate', page: name, url: `https://${host}.example.com` })

  it('navigates by name with domcontentloaded as the default load state', async () => {
    launch()
    const result = await navigate('site-a')
    expect(result).toEqual({
      kind: 'page',
      page: 'site-a',
      url: 'https://site-a.example.com',
      title: 'title of https://site-a.example.com',
      text: 'text of https://site-a.example.com',
      truncated: false,
    })
    expect(context.open[0]?.gotoWaitUntil).toBe('domcontentloaded')
    await session!.act({ kind: 'navigate', page: 'site-a', url: 'https://site-a.example.com/next', waitUntil: 'networkidle' })
    expect(context.open[0]?.gotoWaitUntil).toBe('networkidle')
  })

  it('adopts popups as they open and closes them with their opener', async () => {
    launch()
    await navigate('site-a')
    const [main] = context.open
    const popup = context.openPage(main)
    await SETTLE()
    // Page-less commands address the newest tab, so the popup answers under its auto name.
    expect(await session!.act({ kind: 'snapshot' })).toMatchObject({ kind: 'page', page: 'p1' })
    await session!.act({ kind: 'closePage', page: 'site-a' })
    expect(main?.isClosed()).toBe(true)
    expect(popup.isClosed()).toBe(true)
    expect(context.open).toHaveLength(0)
  })

  it('recycles idle tabs, keeps parked ones, and keeps the browser up while any is parked', async () => {
    launch()
    await navigate('a')
    await navigate('b')
    expect(await session!.act({ kind: 'bringToFront', page: 'b' })).toEqual({ kind: 'acked' })
    const [a, b] = context.open
    expect(b?.broughtToFront).toBe(true)

    clock.now = T0 + IDLE_PAGE_MS
    await session!.sweep()
    expect(a?.isClosed()).toBe(true)
    expect(b?.isClosed()).toBe(false)
    expect(context.closedState).toBe(false)

    clock.now = T0 + BROWSER_IDLE_CLOSE_MS
    await session!.sweep()
    expect(b?.isClosed()).toBe(false)
    expect(context.closedState).toBe(false)

    clock.now = T0 + HELD_PAGE_TTL_MS
    await session!.sweep()
    expect(b?.isClosed()).toBe(true)
    expect(context.closedState).toBe(true)
  })

  it('closes the browser after thirty idle minutes once no tab is left', async () => {
    launch()
    await navigate('a')
    const [a] = context.open

    clock.now = T0 + IDLE_PAGE_MS
    await session!.sweep()
    expect(a?.isClosed()).toBe(true)
    expect(context.closedState).toBe(false)

    clock.now = T0 + BROWSER_IDLE_CLOSE_MS - 1
    await session!.sweep()
    expect(context.closedState).toBe(false)

    clock.now = T0 + BROWSER_IDLE_CLOSE_MS
    await session!.sweep()
    expect(context.closedState).toBe(true)
    await expect(session!.act({ kind: 'snapshot' })).rejects.toMatchObject({ code: 'BROWSER_SESSION_CLOSED' })
  })

  it('keeps a tab that a command picked up while the sweep was closing other tabs', async () => {
    launch()
    await navigate('a')
    await navigate('b')
    const [a, b] = context.open
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    if (a === undefined || b === undefined) throw new Error('expected both tabs')
    a.closeHook = () => gate

    clock.now = T0 + IDLE_PAGE_MS
    const sweeping = session!.sweep()
    await SETTLE()
    clock.now = T0 + IDLE_PAGE_MS + 1
    await session!.act({ kind: 'snapshot', page: 'b' })
    release()
    await sweeping

    expect(a.isClosed()).toBe(true)
    expect(b.isClosed()).toBe(false)
  })

  it('counts a tab the human navigates by hand as in use', async () => {
    launch()
    await navigate('a')
    const [a] = context.open
    clock.now = T0 + 9 * MINUTE
    a?.emit('framenavigated', a.frame)
    clock.now = T0 + IDLE_PAGE_MS
    await session!.sweep()
    expect(a?.isClosed()).toBe(false)
    clock.now = T0 + 9 * MINUTE + IDLE_PAGE_MS
    await session!.sweep()
    expect(a?.isClosed()).toBe(true)
  })

  it('parks a tab on bringToFront and drops the oldest parked tab beyond three', async () => {
    launch()
    for (const name of ['a', 'b', 'c', 'd']) await navigate(name)
    const [a, b, c, d] = context.open
    for (const name of ['a', 'b', 'c']) {
      expect(await session!.act({ kind: 'bringToFront', page: name })).toEqual({ kind: 'acked' })
    }
    expect(await session!.act({ kind: 'bringToFront', page: 'd' })).toMatchObject({
      kind: 'acked',
      notice: expect.stringContaining('"a"'),
    })
    expect(a?.isClosed()).toBe(true)
    expect([b, c, d].map(tab => tab?.isClosed())).toEqual([false, false, false])
  })

  it('takes a parked tab back only when it is navigated by name', async () => {
    launch()
    await navigate('a')
    const [a] = context.open
    await session!.act({ kind: 'bringToFront', page: 'a' })

    const fresh = await session!.act({ kind: 'navigate', url: 'https://other.example.com' })
    expect(fresh).toMatchObject({ kind: 'page', page: 'p1' })
    expect(a?.currentUrl).toBe('https://a.example.com')

    clock.now = T0 + MINUTE
    await navigate('a', 'a-again')
    clock.now = T0 + MINUTE + IDLE_PAGE_MS
    await session!.sweep()
    expect(a?.isClosed()).toBe(true)
  })

  it('reports a navigation that timed out after the document arrived instead of failing', async () => {
    launch()
    const page = context.openPage(null)
    page.gotoHook = async () => {
      page.emit('framenavigated', page.frame)
      throw new playwrightErrors.TimeoutError('page.goto: Timeout 8000ms exceeded.')
    }
    expect(await session!.act({ kind: 'navigate', url: 'https://slow.example.com' })).toEqual({
      kind: 'page',
      page: 'p1',
      url: 'about:blank',
      title: 'title of about:blank',
      text: 'text of about:blank',
      truncated: false,
      stillLoading: true,
    })
  })

  it('still fails a navigation that timed out before the document arrived', async () => {
    launch()
    const page = context.openPage(null)
    page.gotoHook = async () => {
      throw new playwrightErrors.TimeoutError('page.goto: Timeout 8000ms exceeded.')
    }
    await expect(session!.act({ kind: 'navigate', url: 'https://down.example.com' })).rejects.toMatchObject({
      code: 'BROWSER_ACTION_FAILED',
      message: expect.stringContaining('Timeout 8000ms exceeded'),
    })
  })

  it('saves a screenshot to disk instead of returning the image', async () => {
    launch()
    await navigate('a')
    const result = await session!.act({ kind: 'screenshot', page: 'a' })
    expect(result).toMatchObject({ kind: 'screenshot', width: 640, height: 360 })
    if (result.kind !== 'screenshot') throw new Error('expected a screenshot result')
    expect(result.path.startsWith(dir)).toBe(true)
    expect(await readFile(result.path)).toEqual(PNG)
    expect(JSON.stringify(result)).not.toContain('base64')
  })

  it('blames a closed tab rather than the browser when a command fails on it', async () => {
    launch()
    const page = context.openPage(null)
    page.gotoHook = async () => {
      await page.close()
      throw new Error('page.goto: Target page, context or browser has been closed')
    }
    await expect(session!.act({ kind: 'navigate', url: 'https://x.example.com' })).rejects.toMatchObject({
      code: 'BROWSER_ACTION_FAILED',
      message: expect.stringContaining('navigate again to reopen it'),
    })
    expect(context.closedState).toBe(false)
  })
})

describe('BrowserRuntime over a closed session', () => {
  const mockProvider = (ctx: Context, session: () => BrowserSession, onOpen: () => void = () => {}): void => {
    ctx.effect(() => ctx.browser.registerProvider({
      id: 'mock-browser',
      available: () => true,
      open: async () => {
        onOpen()
        return session()
      },
    }))
  }

  it('relaunches transparently so that navigate succeeds on the next session', async () => {
    const ctx = new Context()
    await ctx.plugin(BrowserRuntime)
    let opened = 0
    mockProvider(ctx, () => {
      opened += 1
      const stale = opened === 1
      return {
        act: async (command: BrowserCommand) => {
          if (stale) throw new BrowserError('playwright navigate failed: page.goto: Target page, context or browser has been closed', 'BROWSER_ACTION_FAILED')
          return { kind: 'page', page: 'p1', url: command.kind === 'navigate' ? command.url : '', title: 'relaunched', text: '', truncated: false }
        },
        close: async () => {},
      }
    })
    expect(await ctx.browser.act({ kind: 'navigate', url: 'https://example.com' })).toMatchObject({
      kind: 'page',
      title: 'relaunched',
      url: 'https://example.com',
    })
    expect(opened).toBe(2)
    await ctx.browser.closeSession()
    await ctx.fiber.dispose()
  })

  it('tells the model to navigate again for any other command instead of relaunching', async () => {
    const ctx = new Context()
    await ctx.plugin(BrowserRuntime)
    let opened = 0
    mockProvider(ctx, () => ({
      act: async () => { throw new BrowserError('browser session is closed', 'BROWSER_SESSION_CLOSED') },
      close: async () => {},
    }), () => { opened += 1 })
    await expect(ctx.browser.act({ kind: 'snapshot', page: 'p2' })).rejects.toMatchObject({
      code: 'BROWSER_SESSION_CLOSED',
      message: expect.stringContaining('navigate again'),
    })
    expect(opened).toBe(1)
    await ctx.fiber.dispose()
  })

  it('keeps the session when the failure is about one page', async () => {
    const ctx = new Context()
    await ctx.plugin(BrowserRuntime)
    let closed = 0
    mockProvider(ctx, () => ({
      act: async () => { throw new BrowserError('browser page "p2" was closed during click; navigate again to reopen it', 'BROWSER_ACTION_FAILED') },
      close: async () => { closed += 1 },
    }))
    await expect(ctx.browser.act({ kind: 'click', page: 'p2', selector: '#submit' })).rejects.toMatchObject({ code: 'BROWSER_ACTION_FAILED' })
    expect(closed).toBe(0)
    await ctx.browser.closeSession()
    await ctx.fiber.dispose()
  })
})

describe('screenshot files', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'backlinks-shots-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads the pixel size from the PNG header', () => {
    expect(pngDimensions(PNG)).toEqual({ width: 640, height: 360 })
    expect(() => pngDimensions(Buffer.from('not a png'))).toThrow('not a PNG')
  })

  it('saves under the screenshot directory and prunes only its own old files', async () => {
    const saved = await saveScreenshot(dir, PNG, T0)
    expect(saved.width).toBe(640)
    expect(saved.height).toBe(360)
    expect(saved.path.startsWith(join(dir, 'shot-20231114T221320-'))).toBe(true)
    expect(saved.path.endsWith('.png')).toBe(true)
    expect(await readFile(saved.path)).toEqual(PNG)

    const old = join(dir, 'shot-20200101T000000-abcdef.png')
    const foreign = join(dir, 'notes.png')
    await writeFile(old, PNG)
    await writeFile(foreign, PNG)
    const past = new Date(T0 - SCREENSHOT_MAX_AGE_MS - MINUTE)
    await utimes(old, past, past)
    await utimes(foreign, past, past)

    await pruneScreenshots(dir, T0)
    expect((await readdir(dir)).sort()).toEqual(['notes.png', saved.path.slice(dir.length + 1)])
  })
})

describe('browser tool output', () => {
  it('marks a still-loading page, surfaces notices, and points at the saved screenshot', () => {
    const page = formatBrowserOutput({
      kind: 'page', page: 'p1', url: 'https://slow.example.com', title: 'Slow', text: 'partial', truncated: false, stillLoading: true,
    }, 100)
    expect(page).toContain('[page p1] Slow\nhttps://slow.example.com\n(still loading')
    expect(page.endsWith('\n\npartial')).toBe(true)
    expect(formatBrowserOutput({ kind: 'acked' }, 100)).toBe('ok')
    expect(formatBrowserOutput({ kind: 'acked', notice: 'closed "p3"' }, 100)).toBe('ok — closed "p3"')
    const shot = formatBrowserOutput({ kind: 'screenshot', path: '/tmp/shot.png', width: 640, height: 360 }, 100)
    expect(shot).toBe('screenshot saved to /tmp/shot.png (640x360); the image itself is not shown to you')
  })
})
