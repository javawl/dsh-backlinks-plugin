/**
 * Model-facing `browser` tool and `tool:browser` system-prompt section.
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, GenericResultView, ToolResult } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { assertNever, type JsonValue } from '../../shared/backlinks-types.ts'
import type { BrowserCommand, BrowserResult, BrowserSnapshotCommand } from '../browser/index.ts'

const ACTIONS = [
  'navigate', 'snapshot', 'inspectLinks', 'click', 'fill', 'select', 'press',
  'upload', 'screenshot', 'waitFor', 'closePage', 'bringToFront', 'closeBrowser',
] as const

type BrowserAction = typeof ACTIONS[number]

export interface BrowserCloseBrowserMarker {
  readonly kind: 'closeBrowser'
}

export function parseBrowserArgs(args: Record<string, unknown>): BrowserCommand | BrowserCloseBrowserMarker {
  const action = args.action
  const page = readNonEmpty(args.page, 'page')
  const url = readNonEmpty(args.url, 'url')
  const selector = readSelector(args.selector)
  const value = readNonEmpty(args.value, 'value')
  const waitUntil = readWaitUntil(args.waitUntil)
  const timeoutMs = readPositiveInt(args.timeoutMs, 'timeoutMs')

  const addressed = <T extends BrowserCommand>(command: T): T => (
    page === undefined ? command : { ...command, page }
  )

  switch (action as BrowserAction) {
    case 'bringToFront':
      return addressed({ kind: 'bringToFront' })
    case 'navigate': {
      const target = readUrl(args.url)
      if (target === undefined) throw new Error('browser navigate requires an http(s) url.')
      return addressed({ kind: 'navigate', url: target, ...(waitUntil === undefined ? {} : { waitUntil }) })
    }
    case 'snapshot': {
      const format = readSnapshotFormat(args.format)
      return addressed({
        kind: 'snapshot',
        ...(selector === undefined ? {} : { selector }),
        ...(format === undefined ? {} : { format }),
      })
    }
    case 'inspectLinks': {
      const targetUrl = readNonEmpty(args.targetUrl, 'targetUrl') ?? readNonEmpty(args.url, 'url')
      if (targetUrl === undefined) throw new Error('browser inspectLinks requires targetUrl (or url).')
      return addressed({ kind: 'inspectLinks', targetUrl })
    }
    case 'click':
      if (selector === undefined) throw new Error('browser click requires a selector.')
      return addressed({ kind: 'click', selector })
    case 'fill':
      if (selector === undefined) throw new Error('browser fill requires a selector.')
      if (value === undefined) throw new Error('browser fill requires a value.')
      return addressed({ kind: 'fill', selector, value })
    case 'select':
      if (selector === undefined) throw new Error('browser select requires a selector.')
      if (value === undefined) throw new Error('browser select requires a value.')
      return addressed({ kind: 'select', selector, value })
    case 'press':
      if (typeof args.key !== 'string' || args.key.trim().length === 0) {
        throw new Error('browser press requires a key (for example Enter, Tab).')
      }
      return addressed({ kind: 'press', key: args.key.trim() })
    case 'upload':
      if (selector === undefined) throw new Error('browser upload requires a selector.')
      if (!Array.isArray(args.files) || args.files.length === 0
        || args.files.some(file => typeof file !== 'string' || file.trim().length === 0)) {
        throw new Error('browser upload requires a non-empty files array of paths.')
      }
      return addressed({ kind: 'upload', selector, files: args.files.map(file => String(file)) })
    case 'screenshot':
      return addressed({ kind: 'screenshot' })
    case 'waitFor':
      if (selector === undefined && url === undefined) {
        throw new Error('browser waitFor requires a selector or a url.')
      }
      return addressed({
        kind: 'waitFor',
        ...(selector === undefined ? {} : { selector }),
        ...(url === undefined ? {} : { url }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      })
    case 'closePage':
      return addressed({ kind: 'closePage' })
    case 'closeBrowser':
      return { kind: 'closeBrowser' }
    default:
      return assertNever(action as never, `browser action must be one of ${ACTIONS.join(', ')}.`)
  }
}

function readSnapshotFormat(value: unknown): BrowserSnapshotCommand['format'] {
  if (value === undefined || value === 'text' || value === 'aria' || value === 'interactive') return value
  throw new Error('browser format must be text, aria, or interactive.')
}

function readSelector(value: unknown): string | undefined {
  const raw = readNonEmpty(value, 'selector')
  if (raw === undefined) return undefined
  if (/^xy:(?!\d+,\d+$).*/u.test(raw)) {
    throw new Error('browser xy selector must be xy:<x>,<y> with non-negative integers.')
  }
  if (/^role:[^|]*\|$/u.test(raw) || /^role:\|/u.test(raw)) {
    throw new Error('browser role selector must be role:<role>|<name> with both parts non-empty.')
  }
  if (/^(label|placeholder|text):$/u.test(raw)) {
    throw new Error(`browser ${raw.slice(0, -1)} selector must be ${raw}:<text> with non-empty text.`)
  }
  return raw
}

function readNonEmpty(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`browser ${field} must be a non-empty string.`)
  }
  return value.trim()
}

function readUrl(value: unknown): string | undefined {
  const raw = readNonEmpty(value, 'url')
  if (raw === undefined) return undefined
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('protocol')
    }
    return url.toString()
  } catch {
    throw new Error('browser url must be an absolute http(s) URL.')
  }
}

function readWaitUntil(value: unknown): 'load' | 'domcontentloaded' | 'networkidle' | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value === 'load' || value === 'domcontentloaded' || value === 'networkidle') return value
  throw new Error('browser waitUntil must be load, domcontentloaded, or networkidle.')
}

function readPositiveInt(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`browser ${field} must be a positive integer.`)
  }
  return parsed
}

export function formatBrowserOutput(result: BrowserResult, maxChars: number): string {
  switch (result.kind) {
    case 'page': {
      const header = `[page ${result.page}] ${result.title}\n${result.url}`
        + (result.stillLoading === true ? '\n(still loading: the page is incomplete — waitFor a specific element or snapshot again)' : '')
      const truncated = result.truncated || result.text.length > maxChars
      const body = result.text.slice(0, maxChars) + (truncated ? '\n… (truncated)' : '')
      return `${header}\n\n${body}`
    }
    case 'links': {
      if (result.matches.length === 0) {
        return `[page ${result.page}] ${result.url}\nNo clickable <a href> matching ${result.targetHost} found.`
      }
      const lines = result.matches.map((m, idx) =>
        `#${idx + 1} [${m.linkType}] rel="${m.rel}" text="${m.text}" href=${m.href}`)
      return `[page ${result.page}] ${result.url}\nMatched ${result.matches.length} link(s) for ${result.targetHost}:\n${lines.join('\n')}`
    }
    case 'acked':
      return result.notice === undefined ? 'ok' : `ok — ${result.notice}`
    case 'screenshot':
      return `screenshot saved to ${result.path} (${result.width}x${result.height}); the image itself is not shown to you`
    default:
      return assertNever(result, 'unhandled browser result kind')
  }
}

export function browserIsConcurrencySafe(): boolean {
  return false
}

export function presentBrowserCall(args: Record<string, unknown>): GenericCallView {
  const action = typeof args.action === 'string' ? args.action : 'browser'
  const target = typeof args.url === 'string' && args.url.length > 0
    ? args.url
    : typeof args.selector === 'string' && args.selector.length > 0
      ? args.selector
      : typeof args.key === 'string' && args.key.length > 0
        ? args.key
        : undefined
  return {
    card: 'generic',
    title: `browser ${action}`,
    kind: 'execute',
    ...(target === undefined ? {} : { rawInput: target }),
  }
}

export function presentBrowserResult(_args: Record<string, unknown>, result: ToolResult): GenericResultView | undefined {
  const meta = browserMetaFromMeta(result.meta)
  return meta === undefined ? undefined : { card: 'generic', title: meta.title }
}

export function browserMetaFromValue(value: unknown): JsonValue {
  const outcome = (value as { result?: { kind?: string; title?: string; url?: string; page?: string } } | undefined)?.result
  if (outcome?.kind === 'page' && typeof outcome.title === 'string' && typeof outcome.url === 'string') {
    return {
      kind: 'browser-page',
      title: outcome.title,
      url: outcome.url,
      ...(typeof outcome.page === 'string' ? { page: outcome.page } : {}),
    }
  }
  return { kind: 'browser', outcome: outcome?.kind ?? 'unknown' }
}

export function browserMetaFromMeta(meta: unknown): { title: string } | undefined {
  if (meta === undefined || typeof meta !== 'object' || meta === null) return undefined
  const candidate = meta as { kind?: unknown; title?: unknown }
  return candidate.kind === 'browser-page' && typeof candidate.title === 'string'
    ? { title: candidate.title }
    : undefined
}

export function applyBrowserTool(ctx: Context, timeoutMs: number, maxOutputChars: number): void {
  ctx.systemPrompt.section({
    name: 'tool:browser',
    order: 112,
    text: [
      'Use the browser tool to drive one shared, persistent real-browser session across tabs.',
      'Tabs: navigate returns a page ref like p2; pass that page on every later command for the tab you are working. Work several sites in parallel by giving each its own ref. Omit page only for single-tab serial work.',
      'Selectors address semantically first: role:<role>|<name> (for example role:button|Submit), label:<text>, placeholder:<text>, text:<text>, or bare CSS as fallback; prefix frame(<iframe css>)>> to reach inside an iframe; click also takes xy:<x>,<y> viewport coordinates from an interactive snapshot.',
      'Prefer snapshot with format=aria to read element roles and names, then address them by role/label/placeholder — far more reliable than guessing CSS.',
      'Icon-only sign-in controls may have no text or accessible name: Google/Facebook/GitHub sign-in may be an unnamed link or button, or an accounts.google.com/gsi iframe. Run snapshot with format=interactive on sign-in or registration pages and when a header or footer looks empty. It reports image alt/src, href, class/id, other DOM evidence, sign-in candidates, and click targets (pass css as the selector, or use xy:<x>,<y>; scroll and resnapshot if marked scroll first).',
      'Use sign-in candidates from a complete interactive snapshot to determine whether a provider was found; never infer absence from text or aria. Treat signin=google? as a Google candidate too. If the snapshot is truncated or icons have no identifying evidence, investigate before declaring there is no Google entry.',
      'The window may run offscreen; when a human must step in (CAPTCHA, login), call bringToFront first so the window surfaces. A page you bringToFront is parked for that human: it is kept for up to 24 hours (at most 3 parked pages) and navigating it again takes it back.',
      'Actions: navigate (absolute http(s) url), snapshot (format text|aria|interactive), click/fill/select (selector; fill and select need value), press (key like Enter), upload (selector + files), screenshot (PNG written to disk for humans; you do not see the image), waitFor (selector or url), closePage, closeBrowser.',
      'closeBrowser ends the whole browser session; cookies and logins persist in the profile and the next command relaunches it. Use it once browser work is done and no parked tab is waiting for a human, so the browser does not idle on memory.',
      'Tabs nobody uses for 10 minutes are closed automatically, and with no parked tab the browser closes itself after 30 idle minutes; either way the next navigate relaunches it and reopens the page it names.',
      'The session persists cookies and logins across calls and runs; prefer it for sites that need JavaScript, logins, or form submission. Confirm outcomes with snapshot or waitFor after state-changing actions.',
    ].join(' '),
  })

  ctx.tools.register(defineTool({
    name: 'browser',
    description: 'Drive one shared persistent real-browser session: navigate, read page text, click, fill forms, select options, press keys, upload files, screenshot, wait, close tabs, and end the browser session when done.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: `One of ${ACTIONS.join(', ')}.`,
      },
      page: {
        type: 'string',
        description: 'Tab ref from a navigate result. Pass it on EVERY command while working a tab: navigate with a new ref opens that tab, later commands address it. Omit only for single-tab serial work.',
      },
      url: {
        type: 'string',
        description: 'Absolute http(s) URL for navigate; target for waitFor.',
      },
      targetUrl: {
        type: 'string',
        description: 'Promoted website URL or hostname for inspectLinks (detects clickable <a> links and dofollow/nofollow rel).',
      },
      selector: {
        type: 'string',
        description: 'Element addressing: role:<role>|<name>, label:<text>, placeholder:<text>, text:<text>, bare CSS, optionally prefixed frame(<iframe css>)>>; click also accepts xy:<x>,<y>.',
      },
      format: {
        type: 'string',
        description: 'Snapshot format: text (visible text), aria (roles and accessible names), or interactive (page-wide DOM evidence and click targets for icon-only buttons and iframes without visible text or accessible names).',
      },
      value: {
        type: 'string',
        description: 'Value for fill; option value for select.',
      },
      key: {
        type: 'string',
        description: 'Keyboard key for press, for example Enter or Tab.',
      },
      files: {
        type: 'array',
        items: { type: 'string' },
        description: 'File paths for upload.',
      },
      waitUntil: {
        type: 'string',
        description: 'navigate load state to wait for: load, domcontentloaded (default), or networkidle.',
      },
      timeoutMs: {
        type: 'number',
        description: 'waitFor timeout in milliseconds.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true },
          result: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', required: true, const: 'page' },
                  page: { type: 'string', required: true },
                  url: { type: 'string', required: true },
                  title: { type: 'string', required: true },
                  text: { type: 'string', required: true },
                  truncated: { type: 'boolean', required: true },
                  stillLoading: { type: 'boolean' },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', required: true, const: 'acked' },
                  notice: { type: 'string' },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', required: true, const: 'screenshot' },
                  path: { type: 'string', required: true },
                  width: { type: 'number', required: true },
                  height: { type: 'number', required: true },
                },
              },
            ],
          },
        },
      },
      render: (_args, value) => [
        { type: 'text', text: formatBrowserOutput((value as { result: BrowserResult }).result, maxOutputChars) },
      ],
      presentationMeta: (_args, value) => browserMetaFromValue(value) as never,
    },
    timeoutMs,
    isConcurrencySafe: browserIsConcurrencySafe,
    async execute(args: Record<string, unknown>, exec) {
      const command = parseBrowserArgs(args)
      if (command.kind === 'closeBrowser') {
        await ctx.browser.closeSession()
        return { action: String(args.action), result: { kind: 'acked' as const } }
      }
      const bounded: BrowserCommand = command.kind === 'navigate' || command.kind === 'snapshot'
        ? { ...command, maxChars: maxOutputChars }
        : command
      const result = await ctx.browser.act(bounded, exec.signal)
      return { action: String(args.action), result }
    },
    presentCall: presentBrowserCall,
    presentResult: presentBrowserResult,
  }))
}
