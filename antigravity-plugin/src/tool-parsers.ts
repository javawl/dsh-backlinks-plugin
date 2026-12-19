import type {
  BacklinkBadgeInput,
  BacklinkBatchSourceProvider,
  BacklinkItemResult,
  BacklinkLinkType,
  BacklinkPaymentType,
  ClassificationConfidence,
  MailboxProvider,
} from '../../src/host/backlinks/types.ts'
import type {
  BrowserAutomationProvider,
  BrowserCommand,
  BrowserResult,
  BrowserSession,
  BrowserSnapshotCommand,
} from '../../src/host/browser/types.ts'
import {
  assertNever,
  enforceNofollowOnAnchors,
  guardAgentCategory,
  normalizeControlledAgentTags,
} from '../../src/shared/backlinks-types.ts'
import type { ItemRunTracker } from './item-tracker.ts'
import type { LeaseKeeper } from './lease-keeper.ts'

export const BACKLINKS_ACTIONS = [
  'batch_list',
  'batch_get',
  'batch_claim',
  'lease_heartbeat',
  'lease_release',
  'item_result',
  'badge_add',
  'badge_remove',
  'source_tags',
  'mailbox_create',
  'mail_wait',
] as const

export type BacklinksAction = (typeof BACKLINKS_ACTIONS)[number]

export const BROWSER_ACTIONS = [
  'navigate',
  'snapshot',
  'inspectLinks',
  'click',
  'fill',
  'select',
  'press',
  'upload',
  'screenshot',
  'waitFor',
  'closePage',
  'bringToFront',
  'closeBrowser',
] as const

export type BrowserAction = (typeof BROWSER_ACTIONS)[number]

function readId(args: Record<string, unknown>, field: string): number {
  const parsed = Number(args[field])
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`backlinks ${field} must be a positive integer.`)
  }
  return parsed
}

function readNonEmpty(args: Record<string, unknown>, field: string): string {
  const value = args[field]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`backlinks ${field} must be a non-empty string.`)
  }
  return value.trim()
}

function readOptionalString(args: Record<string, unknown>, field: string): string | undefined {
  const value = args[field]
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') {
    throw new Error(`backlinks ${field} must be a string.`)
  }
  return value
}

function readOptionalConfidence(args: Record<string, unknown>): ClassificationConfidence | undefined {
  const raw = readOptionalString(args, 'classificationConfidence')?.trim()
  if (!raw) return undefined
  if (raw === 'high' || raw === 'medium' || raw === 'low') return raw
  throw new Error('backlinks classificationConfidence must be high, medium, or low.')
}

function readOptionalLinkType(args: Record<string, unknown>): BacklinkLinkType | undefined {
  const raw = readOptionalString(args, 'linkType')?.trim().toLowerCase()
  if (!raw) return undefined
  if (raw === 'dofollow' || raw === 'nofollow') return raw
  throw new Error('backlinks linkType must be dofollow or nofollow.')
}

function readOptionalPaymentType(args: Record<string, unknown>): BacklinkPaymentType | undefined {
  const raw = readOptionalString(args, 'paymentType')?.trim().toLowerCase()
  if (!raw) return undefined
  if (raw === 'free' || raw === 'paid' || raw === 'exchange') return raw
  throw new Error('backlinks paymentType must be free, paid, or exchange.')
}

export function parseItemResult(args: Record<string, unknown>): BacklinkItemResult {
  const evidence = readOptionalString(args, 'evidence')
  const rawCategory = readOptionalString(args, 'category')?.trim()
  const classificationConfidence = readOptionalConfidence(args)
  const classificationReason = readOptionalString(args, 'classificationReason')?.trim()
  const paymentType = readOptionalPaymentType(args)
  const discoveredSubmitUrl = readOptionalString(args, 'discoveredSubmitUrl')?.trim()

  const buildMeta = (publicUrl: string | undefined, includeLinkType: boolean) => {
    const guarded = guardAgentCategory(rawCategory, publicUrl)
    const linkType = includeLinkType ? readOptionalLinkType(args) : undefined
    const reason = guarded.correctedFrom
      ? `公开链接命中评论锚点，由「${guarded.correctedFrom}」自动纠偏为「${guarded.category}」`
      : classificationReason
    return {
      ...(guarded.category === undefined ? {} : { category: guarded.category }),
      ...(classificationConfidence === undefined ? {} : { classificationConfidence }),
      ...(reason === undefined ? {} : { classificationReason: reason }),
      ...(linkType === undefined ? {} : { linkType }),
      ...(paymentType === undefined ? {} : { paymentType }),
      ...(discoveredSubmitUrl === undefined ? {} : { discoveredSubmitUrl }),
    }
  }

  switch (args.status) {
    case 'live': {
      const publicUrl = readNonEmpty(args, 'publicUrl')
      return {
        status: 'live',
        publicUrl,
        anchorText: readNonEmpty(args, 'anchorText'),
        targetUrl: readNonEmpty(args, 'targetUrl'),
        ...(evidence === undefined ? {} : { evidence }),
        ...buildMeta(publicUrl, true),
      }
    }
    case 'submitted': {
      const publicUrl = readOptionalString(args, 'publicUrl')
      return {
        status: 'submitted',
        ...(publicUrl === undefined ? {} : { publicUrl }),
        anchorText: readNonEmpty(args, 'anchorText'),
        targetUrl: readNonEmpty(args, 'targetUrl'),
        ...(evidence === undefined ? {} : { evidence }),
        ...buildMeta(publicUrl, true),
      }
    }
    case 'failed': {
      const failureMode = args.failureMode
      if (failureMode !== 'retryable' && failureMode !== 'manual_required') {
        throw new Error('backlinks failureMode must be retryable or manual_required.')
      }
      return {
        status: 'failed',
        failureMode,
        failureReason: readNonEmpty(args, 'failureReason'),
        ...(evidence === undefined ? {} : { evidence }),
        ...buildMeta(undefined, false),
      }
    }
    case 'skipped':
      return {
        status: 'skipped',
        skipReason: readNonEmpty(args, 'skipReason'),
        ...buildMeta(undefined, false),
      }
    default:
      throw new Error('backlinks item_result requires status live, submitted, failed, or skipped.')
  }
}

export interface BacklinksExecutionDeps {
  readonly batchSource: BacklinkBatchSourceProvider
  readonly mailbox: MailboxProvider
  readonly leaseKeeper: LeaseKeeper
  readonly itemTracker?: ItemRunTracker
}

export interface BacklinksActionOutput {
  readonly action: BacklinksAction
  readonly summary: string
  readonly data: unknown
  readonly text: string
}

function assertBatchSourceReady(provider: BacklinkBatchSourceProvider): void {
  if (!provider.available()) {
    throw new Error(
      'Supermanager 尚未配置令牌：请先打开「外链批次控制台」（调用 open_backlinks_console 或从侧边栏打开）填写 Supermanager 地址与 Agent Token，或在环境变量 / ~/.dsh/.env 中设置 SUPERMANAGER_BASE_URL 与 SUPERMANAGER_TOKEN。',
    )
  }
}

function assertMailboxReady(provider: MailboxProvider): void {
  if (!provider.available()) {
    throw new Error(
      'Cloud-mail 尚未配置令牌：请先打开「外链批次控制台」（open_backlinks_console）填写 Cloud-mail 接口地址与 API Token，或在环境变量 / ~/.dsh/.env 中设置 CLOUDMAIL_BASE_URL 与 CLOUDMAIL_TOKEN。',
    )
  }
}

export async function executeBacklinksAction(
  args: Record<string, unknown>,
  deps: BacklinksExecutionDeps,
  signal?: AbortSignal,
): Promise<BacklinksActionOutput> {
  const action = args.action as BacklinksAction
  deps.leaseKeeper.touchActivity(
    typeof args.leaseId === 'number' && Number.isSafeInteger(args.leaseId) ? args.leaseId : undefined,
  )

  let summary: string
  let data: unknown

  switch (action) {
    case 'batch_list': {
      assertBatchSourceReady(deps.batchSource)
      const batches = await deps.batchSource.listBatches(signal)
      summary = `${batches.length} batch(es)`
      data = { batches }
      break
    }
    case 'batch_get': {
      assertBatchSourceReady(deps.batchSource)
      const detail = await deps.batchSource.getBatch(readId(args, 'batchId'), signal)
      deps.itemTracker?.registerItems(detail.items)
      summary = `${detail.batch.name}: ${detail.items.length} item(s)`
      data = detail
      break
    }
    case 'batch_claim': {
      assertBatchSourceReady(deps.batchSource)
      const batchId = readId(args, 'batchId')
      const itemIds = Array.isArray(args.itemIds)
        ? args.itemIds.map(Number).filter(id => Number.isSafeInteger(id) && id > 0)
        : undefined
      const claim = await deps.batchSource.claim(batchId, itemIds, signal)
      deps.itemTracker?.registerItems(claim.items)
      deps.leaseKeeper.track({
        leaseId: claim.leaseId,
        batchId,
        itemCount: claim.items.length,
        leaseExpiresAt: claim.leaseExpiresAt,
      })
      summary = `lease ${claim.leaseId} over ${claim.items.length} item(s) (auto-heartbeat active)`
      data = { ...claim, autoHeartbeat: true }
      break
    }
    case 'lease_heartbeat': {
      assertBatchSourceReady(deps.batchSource)
      const heartbeat = await deps.batchSource.heartbeat(readId(args, 'leaseId'), signal)
      deps.leaseKeeper.recordManualHeartbeat(heartbeat)
      summary = `lease ${heartbeat.leaseId} renewed`
      data = heartbeat
      break
    }
    case 'lease_release': {
      assertBatchSourceReady(deps.batchSource)
      const leaseId = readId(args, 'leaseId')
      deps.leaseKeeper.untrack(leaseId)
      await deps.batchSource.release(leaseId, signal)
      summary = `lease ${leaseId} released`
      data = { leaseId }
      break
    }
    case 'item_result': {
      assertBatchSourceReady(deps.batchSource)
      const itemId = readId(args, 'itemId')
      const parsed = parseItemResult(args)
      const enriched = deps.itemTracker ? deps.itemTracker.enrichResult(itemId, parsed) : parsed
      const outcome = await deps.batchSource.reportItemResult(itemId, enriched, signal)
      const tracked = deps.itemTracker?.getItem(itemId)
      const autoTags = deps.itemTracker ? deps.itemTracker.deriveDeterministicTags(itemId, enriched) : []
      let autoTagged: readonly string[] = []
      if (tracked && autoTags.length > 0 && args.autoTag !== false) {
        try {
          await deps.batchSource.tagSource(tracked.sourceId, autoTags, signal)
          autoTagged = autoTags
        } catch {
          // Best-effort deterministic tagging must never fail item_result writeback
        }
      }
      summary = `item ${outcome.itemStatus}`
        + (enriched.category ? ` [${enriched.category}]` : '')
        + (autoTagged.length > 0 ? ` · auto-tags: ${autoTagged.join(', ')}` : '')
      data = {
        ...outcome,
        ...(enriched.category ? { category: enriched.category } : {}),
        ...('linkType' in enriched && enriched.linkType ? { linkType: enriched.linkType } : {}),
        ...(autoTagged.length > 0 ? { autoTags: autoTagged } : {}),
      }
      break
    }
    case 'badge_add': {
      assertBatchSourceReady(deps.batchSource)
      const normalizedHtml = enforceNofollowOnAnchors(readNonEmpty(args, 'html'))
      deps.itemTracker?.recordBadgeHtml(normalizedHtml)
      const badge: BacklinkBadgeInput = {
        name: readNonEmpty(args, 'name'),
        html: normalizedHtml,
        ...(args.isActive === undefined ? {} : { isActive: args.isActive !== false }),
      }
      const outcome = await deps.batchSource.addBadge(readId(args, 'websiteId'), badge, signal)
      summary = `badge ${outcome.backlinkId} created; `
        + (outcome.callbackTriggered
          ? 'site refresh callback fired — still curl the site page to confirm the badge is live'
          : 'site refresh callback did NOT fire — curl the website footer refresh URL, then verify the badge on the live page')
      data = outcome
      break
    }
    case 'badge_remove': {
      assertBatchSourceReady(deps.batchSource)
      const outcome = await deps.batchSource.removeBadge(
        readId(args, 'websiteId'),
        readId(args, 'backlinkId'),
        signal,
      )
      summary = `badge ${outcome.backlinkId} removed; `
        + (outcome.callbackTriggered
          ? 'site refresh callback fired — still curl the site footer refresh URL to confirm removal'
          : 'site refresh callback did NOT fire — curl the website footer refresh URL to clear the temporary badge')
      data = outcome
      break
    }
    case 'source_tags': {
      assertBatchSourceReady(deps.batchSource)
      const names = args.tags
      if (
        !Array.isArray(names)
        || names.length === 0
        || names.length > 10
        || names.some(name => typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100)
      ) {
        throw new Error('backlinks source_tags requires a tags array of 1-10 non-empty names.')
      }
      const { canonical, dropped } = normalizeControlledAgentTags(names as string[])
      const sourceId = readId(args, 'sourceId')
      if (canonical.length === 0) {
        summary = `no controlled tags recognized (dropped: ${dropped.join(', ')})`
        data = { sourceId, attached: [], replaced: [], dropped }
        break
      }
      const outcome = await deps.batchSource.tagSource(sourceId, canonical, signal)
      const allDropped = [...new Set([...(outcome.dropped ?? []), ...dropped])]
      summary = `tags ${canonical.join(', ')} attached to source ${sourceId}`
        + (outcome.replaced && outcome.replaced.length > 0 ? ` (replaced: ${outcome.replaced.join(', ')})` : '')
        + (allDropped.length > 0 ? ` (dropped: ${allDropped.join(', ')})` : '')
      data = { ...outcome, ...(allDropped.length > 0 ? { dropped: allDropped } : {}) }
      break
    }
    case 'mailbox_create': {
      assertMailboxReady(deps.mailbox)
      const localPart = readNonEmpty(args, 'localPart')
      if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(localPart)) {
        throw new Error('backlinks localPart may contain only letters, digits, dots, underscores, and dashes.')
      }
      const address = await deps.mailbox.createMailbox(
        { localPart, domain: readNonEmpty(args, 'domain') },
        signal,
      )
      summary = address.email
      data = address
      break
    }
    case 'mail_wait': {
      assertMailboxReady(deps.mailbox)
      const email = readNonEmpty(args, 'mailEmail')
      const waitTimeoutMs = args.waitTimeoutMs === undefined ? 120_000 : Number(args.waitTimeoutMs)
      if (!Number.isSafeInteger(waitTimeoutMs) || waitTimeoutMs <= 0) {
        throw new Error('backlinks waitTimeoutMs must be a positive integer.')
      }
      const subjectContains = readOptionalString(args, 'subjectContains')
      const fromContains = readOptionalString(args, 'fromContains')
      const mail = await deps.mailbox.pollMail(
        { email },
        {
          ...(subjectContains === undefined ? {} : { subjectContains }),
          ...(fromContains === undefined ? {} : { fromContains }),
          timeoutMs: waitTimeoutMs,
          intervalMs: 5_000,
        },
        signal,
      )
      if (mail !== null) {
        deps.itemTracker?.recordVerificationMail(mail.from, mail.link)
      }
      summary = mail === null ? 'no matching mail before timeout' : (mail.subject || 'mail received')
      data = mail ?? { timedOut: true }
      break
    }
    default:
      return assertNever(action, `backlinks action must be one of ${BACKLINKS_ACTIONS.join(', ')}.`)
  }

  return {
    action,
    summary,
    data,
    text: `${summary}\n${JSON.stringify(data)}`,
  }
}

export interface BrowserCloseBrowserMarker {
  readonly kind: 'closeBrowser'
}

function readBrowserNonEmpty(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`backlink_browser ${field} must be a non-empty string.`)
  }
  return value.trim()
}

function readBrowserUrl(value: unknown): string | undefined {
  const raw = readBrowserNonEmpty(value, 'url')
  if (raw === undefined) return undefined
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('protocol')
    }
    return url.toString()
  } catch {
    throw new Error('backlink_browser url must be an absolute http(s) URL.')
  }
}

function readWaitUntil(value: unknown): 'load' | 'domcontentloaded' | 'networkidle' | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value === 'load' || value === 'domcontentloaded' || value === 'networkidle') return value
  throw new Error('backlink_browser waitUntil must be load, domcontentloaded, or networkidle.')
}

function readPositiveInt(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`backlink_browser ${field} must be a positive integer.`)
  }
  return parsed
}

function readSnapshotFormat(value: unknown): BrowserSnapshotCommand['format'] {
  if (value === undefined || value === 'text' || value === 'aria' || value === 'interactive') return value
  throw new Error('backlink_browser format must be text, aria, or interactive.')
}

function readSelector(value: unknown): string | undefined {
  const raw = readBrowserNonEmpty(value, 'selector')
  if (raw === undefined) return undefined
  if (/^xy:(?!\d+,\d+$).*/u.test(raw)) {
    throw new Error('backlink_browser xy selector must be xy:<x>,<y> with non-negative integers.')
  }
  if (/^role:[^|]*\|$/u.test(raw) || /^role:\|/u.test(raw)) {
    throw new Error('backlink_browser role selector must be role:<role>|<name> with both parts non-empty.')
  }
  if (/^(label|placeholder|text):$/u.test(raw)) {
    throw new Error(`backlink_browser ${raw.slice(0, -1)} selector must be ${raw}:<text> with non-empty text.`)
  }
  return raw
}

export function parseBrowserArgs(args: Record<string, unknown>): BrowserCommand | BrowserCloseBrowserMarker {
  const action = args.action
  const page = readBrowserNonEmpty(args.page, 'page')
  const url = readBrowserNonEmpty(args.url, 'url')
  const selector = readSelector(args.selector)
  const value = readBrowserNonEmpty(args.value, 'value')
  const waitUntil = readWaitUntil(args.waitUntil)
  const timeoutMs = readPositiveInt(args.timeoutMs, 'timeoutMs')

  const addressed = <T extends BrowserCommand>(command: T): T =>
    page === undefined ? command : { ...command, page }

  switch (action as BrowserAction) {
    case 'bringToFront':
      return addressed({ kind: 'bringToFront' })
    case 'navigate': {
      const target = readBrowserUrl(args.url)
      if (target === undefined) throw new Error('backlink_browser navigate requires an http(s) url.')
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
      const targetUrl = readBrowserNonEmpty(args.targetUrl, 'targetUrl') ?? readBrowserNonEmpty(args.url, 'url')
      if (targetUrl === undefined) throw new Error('backlink_browser inspectLinks requires targetUrl (or url).')
      return addressed({ kind: 'inspectLinks', targetUrl })
    }
    case 'click':
      if (selector === undefined) throw new Error('backlink_browser click requires a selector.')
      return addressed({ kind: 'click', selector })
    case 'fill':
      if (selector === undefined) throw new Error('backlink_browser fill requires a selector.')
      if (value === undefined) throw new Error('backlink_browser fill requires a value.')
      return addressed({ kind: 'fill', selector, value })
    case 'select':
      if (selector === undefined) throw new Error('backlink_browser select requires a selector.')
      if (value === undefined) throw new Error('backlink_browser select requires a value.')
      return addressed({ kind: 'select', selector, value })
    case 'press':
      if (typeof args.key !== 'string' || args.key.trim().length === 0) {
        throw new Error('backlink_browser press requires a key (for example Enter, Tab).')
      }
      return addressed({ kind: 'press', key: args.key.trim() })
    case 'upload':
      if (selector === undefined) throw new Error('backlink_browser upload requires a selector.')
      if (
        !Array.isArray(args.files)
        || args.files.length === 0
        || args.files.some(file => typeof file !== 'string' || file.trim().length === 0)
      ) {
        throw new Error('backlink_browser upload requires a non-empty files array of paths.')
      }
      return addressed({ kind: 'upload', selector, files: args.files.map(file => String(file)) })
    case 'screenshot':
      return addressed({ kind: 'screenshot' })
    case 'waitFor':
      if (selector === undefined && url === undefined) {
        throw new Error('backlink_browser waitFor requires a selector or a url.')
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
      return assertNever(action as never, `backlink_browser action must be one of ${BROWSER_ACTIONS.join(', ')}.`)
  }
}

export function formatBrowserOutput(result: BrowserResult, maxChars = 60_000): string {
  switch (result.kind) {
    case 'page': {
      const header = `[page ${result.page}] ${result.title}\n${result.url}`
        + (result.stillLoading === true
          ? '\n(still loading: the page is incomplete — waitFor a specific element or snapshot again)'
          : '')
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

import { BrowserError } from '../../src/host/browser/types.ts'

function isSessionGone(error: BrowserError): boolean {
  return error.code === 'BROWSER_SESSION_CLOSED' || error.message.includes('has been closed')
}

export class BrowserController {
  private session: BrowserSession | null = null
  private opening: Promise<BrowserSession> | null = null

  constructor(
    private readonly resolveProvider: () => BrowserAutomationProvider,
    private readonly maxOutputChars = 60_000,
    private readonly onResult?: (result: BrowserResult) => void,
  ) {}

  isRunning(): boolean {
    return this.session !== null
  }

  private ensureSession(signal?: AbortSignal): Promise<BrowserSession> {
    if (this.session !== null) return Promise.resolve(this.session)
    if (this.opening === null) {
      this.opening = this.resolveProvider()
        .open(signal)
        .then(
          (opened) => {
            this.session = opened
            this.opening = null
            return opened
          },
          (error) => {
            this.opening = null
            throw error
          },
        )
    }
    return this.opening
  }

  private async discardSession(): Promise<void> {
    const current = this.session
    this.session = null
    try {
      await current?.close()
    } catch {
      // Ignore already-closed browser errors
    }
  }

  private async dispatch(command: BrowserCommand, signal?: AbortSignal): Promise<BrowserResult> {
    const session = await this.ensureSession(signal)
    if (signal?.aborted) throw new BrowserError('browser command aborted before dispatch', 'BROWSER_ABORTED')
    try {
      return await session.act(command, signal)
    } catch (error) {
      if (error instanceof BrowserError) {
        if (!isSessionGone(error)) throw error
        await this.discardSession()
        if (command.kind !== 'navigate') {
          throw new BrowserError(
            'browser session is closed; navigate again to relaunch the browser and reopen the page',
            'BROWSER_SESSION_CLOSED',
          )
        }
        const relaunched = await this.ensureSession(signal)
        return await relaunched.act(command, signal)
      }
      await this.discardSession()
      throw new BrowserError(
        `browser command "${command.kind}" failed: ${String(error instanceof Error ? error.message : error)}`,
        'BROWSER_ACTION_FAILED',
        { cause: error },
      )
    }
  }

  async execute(args: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string; result: BrowserResult }> {
    const command = parseBrowserArgs(args)
    if (command.kind === 'closeBrowser') {
      await this.close()
      const result: BrowserResult = { kind: 'acked' }
      return { text: formatBrowserOutput(result, this.maxOutputChars), result }
    }
    const bounded: BrowserCommand = command.kind === 'navigate' || command.kind === 'snapshot'
      ? { ...command, maxChars: this.maxOutputChars }
      : command
    const result = await this.dispatch(bounded, signal)
    this.onResult?.(result)
    return { text: formatBrowserOutput(result, this.maxOutputChars), result }
  }

  async close(): Promise<void> {
    if (this.opening !== null) {
      await this.opening.catch(() => undefined)
    }
    await this.discardSession()
  }
}
