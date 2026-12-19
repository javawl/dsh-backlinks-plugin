/**
 * Model-facing `backlinks` tool and `tool:backlinks` system-prompt section.
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, GenericResultView, ToolResult } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {
  assertNever,
  CANONICAL_BACKLINK_CATEGORIES,
  CONTROLLED_AGENT_TAGS,
  enforceNofollowOnAnchors,
  guardAgentCategory,
  normalizeControlledAgentTags,
  type BacklinkLinkType,
  type BacklinkPaymentType,
  type ClassificationConfidence,
  type JsonValue,
} from '../../shared/backlinks-types.ts'
import type { BacklinkBadgeInput, BacklinkItemResult } from '../backlinks/index.ts'

const ACTIONS = [
  'batch_list', 'batch_get', 'batch_claim', 'lease_heartbeat', 'lease_release',
  'item_result', 'badge_add', 'badge_remove', 'source_tags', 'mailbox_create', 'mail_wait',
] as const

type BacklinksAction = typeof ACTIONS[number]

function readAction(args: Record<string, unknown>): BacklinksAction {
  return args.action as BacklinksAction
}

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

export function renderBacklinksValue(value: unknown): string {
  const record = (value as { summary?: unknown; data?: unknown } | undefined) ?? {}
  const summary = typeof record.summary === 'string' ? record.summary : ''
  const data = (record.data === undefined ? null : record.data) as JsonValue
  return `${summary}\n${JSON.stringify(data)}`
}

export function presentBacklinksCall(args: Record<string, unknown>): GenericCallView {
  const action = typeof args.action === 'string' ? args.action : 'backlinks'
  const target = args.batchId ?? args.leaseId ?? args.itemId ?? args.backlinkId ?? args.websiteId ?? args.mailEmail
  const rawInput = typeof target === 'string' ? target : typeof target === 'number' ? String(target) : undefined
  return {
    card: 'generic',
    title: `backlinks ${action}`,
    kind: 'execute',
    ...(rawInput === undefined ? {} : { rawInput }),
  }
}

export function backlinksMetaFromValue(value: unknown): JsonValue {
  const record = (value as { action?: unknown; summary?: unknown } | undefined) ?? {}
  return {
    kind: 'backlinks',
    action: typeof record.action === 'string' ? record.action : 'unknown',
    summary: typeof record.summary === 'string' ? record.summary : '',
  }
}

export function backlinksMetaFromMeta(meta: unknown): { summary: string } | undefined {
  if (meta === undefined || typeof meta !== 'object' || meta === null) return undefined
  const candidate = meta as { kind?: unknown; summary?: unknown }
  return candidate.kind === 'backlinks' && typeof candidate.summary === 'string'
    ? { summary: candidate.summary }
    : undefined
}

export function presentBacklinksResult(_args: Record<string, unknown>, result: ToolResult): GenericResultView | undefined {
  const meta = backlinksMetaFromMeta(result.meta)
  return meta === undefined ? undefined : { card: 'generic', title: meta.summary }
}

export function backlinksIsConcurrencySafe(): boolean {
  return false
}

export function applyBacklinksTool(ctx: Context, timeoutMs: number): void {
  ctx.systemPrompt.section({
    name: 'tool:backlinks',
    order: 113,
    text: [
      'Use the backlinks tool to run the publish-batch workflow against the backlink management backend:',
      'batch_list → batch_get (pick a batch) → batch_claim (grants a lease; heartbeat every ~30s while working)',
      '→ per item: browser publishes on the target site, then item_result reports live/submitted/failed/skipped',
      '→ lease_release when done. mailbox_create + mail_wait receive site verification codes (returns code and first link).',
      'badge_add installs a reciprocal footer badge when a site requires exchange (all <a> tags are forced to pure rel="nofollow"); badge_remove deletes a temporary badge immediately after verify-only submission.',
      'source_tags attaches tags to the target site by name after a publish attempt (免徽章/要徽章/可复用/有盾…); idempotent add-only.',
      'Verify before publishing: an item whose publishStatus is submitted or live, or whose publishedUrl is set, is already published — never claim or re-submit it, and a source with such a record on any item of the batch is done too; an existing link to the promoted website found on the target site also means already published — report skipped with the reason.',
      'Never re-submit an item whose outcome is unknown: report failed with failureMode manual_required instead.',
    ].join(' '),
  })

  ctx.tools.register(defineTool({
    name: 'backlinks',
    description: 'Run the publish-batch workflow: list/detail/claim batches, keep the lease alive, report per-item results, create verification mailboxes, wait for verification mail, and add reciprocal badges.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: `One of ${ACTIONS.join(', ')}.`,
      },
      batchId: { type: 'number', description: 'Batch id for batch_get / batch_claim.' },
      itemIds: {
        type: 'array',
        items: { type: 'number' },
        description: 'Optional explicit plan-item subset for batch_claim; omitted claims pending + retryable.',
      },
      leaseId: { type: 'number', description: 'Lease id for lease_heartbeat / lease_release.' },
      itemId: { type: 'number', description: 'Plan item id for item_result.' },
      websiteId: { type: 'number', description: 'Website id for badge_add / badge_remove.' },
      backlinkId: { type: 'number', description: 'Footer backlink id for badge_remove (returned by badge_add).' },
      sourceId: { type: 'number', description: 'Source id (target site) for source_tags; from batch item sourceId.' },
      status: { type: 'string', description: 'item_result status: live, submitted, failed, or skipped.' },
      publicUrl: { type: 'string', description: 'Verified public listing URL (required for live).' },
      anchorText: { type: 'string', description: 'Anchor text used (live/submitted).' },
      targetUrl: { type: 'string', description: 'Target URL used (live/submitted).' },
      evidence: { type: 'string', description: 'One-line evidence note stored with the result.' },
      category: {
        type: 'string',
        description: `Placement-mechanism category (one of: ${CANONICAL_BACKLINK_CATEGORIES.join(', ')}). Required on live/submitted; optional on failed/skipped when observed.`,
      },
      classificationConfidence: {
        type: 'string',
        description: 'Category confidence: high (verified live/submitted placement), medium, or low.',
      },
      classificationReason: {
        type: 'string',
        description: 'Short Chinese reason explaining the chosen placement category.',
      },
      linkType: {
        type: 'string',
        description: 'Measured link rel attribute on live public page: dofollow or nofollow.',
      },
      paymentType: {
        type: 'string',
        description: 'Observed payment model: free, paid, or exchange.',
      },
      discoveredSubmitUrl: {
        type: 'string',
        description: 'Real submission form URL discovered during execution (fills empty submit_url).',
      },
      failureMode: { type: 'string', description: 'failed classification: retryable or manual_required.' },
      failureReason: { type: 'string', description: 'Why the item failed.' },
      skipReason: { type: 'string', description: 'Why the item is skipped.' },
      name: { type: 'string', description: 'Badge name for badge_add.' },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: `source_tags: 1-10 controlled tag names from (${CONTROLLED_AGENT_TAGS.join(', ')}); exclusive groups auto-replace conflicting tags.`,
      },
      html: { type: 'string', description: 'Badge HTML for badge_add (all <a> tags automatically forced to pure rel="nofollow").' },
      isActive: { type: 'boolean', description: 'Activate the badge immediately (default true).' },
      localPart: { type: 'string', description: 'Mailbox local part for mailbox_create.' },
      domain: { type: 'string', description: 'Mail domain for mailbox_create.' },
      mailEmail: { type: 'string', description: 'Mailbox address for mail_wait.' },
      subjectContains: { type: 'string', description: 'Subject filter for mail_wait.' },
      fromContains: { type: 'string', description: 'Sender filter for mail_wait.' },
      waitTimeoutMs: { type: 'number', description: 'Total wait bound for mail_wait in milliseconds.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true },
          summary: { type: 'string', required: true },
          data: { type: 'json', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderBacklinksValue(value) }],
      presentationMeta: (_args, value) => backlinksMetaFromValue(value) as never,
    },
    timeoutMs,
    isConcurrencySafe: backlinksIsConcurrencySafe,
    async execute(args: Record<string, unknown>, exec) {
      const action = readAction(args)
      let summary: string
      let data: unknown
      switch (action) {
        case 'batch_list': {
          const batches = await ctx.backlinks.listBatches(exec.signal)
          summary = `${batches.length} batch(es)`
          data = { batches }
          break
        }
        case 'batch_get': {
          const detail = await ctx.backlinks.getBatch(readId(args, 'batchId'), exec.signal)
          summary = `${detail.batch.name}: ${detail.items.length} item(s)`
          data = detail
          break
        }
        case 'batch_claim': {
          const itemIds = Array.isArray(args.itemIds)
            ? args.itemIds.map(Number).filter(id => Number.isSafeInteger(id) && id > 0)
            : undefined
          const claim = await ctx.backlinks.claim(readId(args, 'batchId'), itemIds, exec.signal)
          summary = `lease ${claim.leaseId} over ${claim.items.length} item(s)`
          data = claim
          break
        }
        case 'lease_heartbeat': {
          const heartbeat = await ctx.backlinks.heartbeat(readId(args, 'leaseId'), exec.signal)
          summary = `lease ${heartbeat.leaseId} renewed`
          data = heartbeat
          break
        }
        case 'lease_release': {
          const leaseId = readId(args, 'leaseId')
          await ctx.backlinks.release(leaseId, exec.signal)
          summary = `lease ${leaseId} released`
          data = { leaseId }
          break
        }
        case 'item_result': {
          const result = parseItemResult(args)
          const outcome = await ctx.backlinks.reportItemResult(readId(args, 'itemId'), result, exec.signal)
          summary = `item ${outcome.itemStatus}`
          data = outcome
          break
        }
        case 'badge_add': {
          const badge: BacklinkBadgeInput = {
            name: readNonEmpty(args, 'name'),
            html: enforceNofollowOnAnchors(readNonEmpty(args, 'html')),
            ...(args.isActive === undefined ? {} : { isActive: args.isActive !== false }),
          }
          const outcome = await ctx.backlinks.addBadge(readId(args, 'websiteId'), badge, exec.signal)
          summary = `badge ${outcome.backlinkId} created; `
            + (outcome.callbackTriggered
              ? 'site refresh callback fired — still curl the site page to confirm the badge is live'
              : 'site refresh callback did NOT fire — curl the website footer refresh URL, then verify the badge on the live page')
          data = outcome
          break
        }
        case 'badge_remove': {
          const outcome = await ctx.backlinks.removeBadge(
            readId(args, 'websiteId'),
            readId(args, 'backlinkId'),
            exec.signal,
          )
          summary = `badge ${outcome.backlinkId} removed; `
            + (outcome.callbackTriggered
              ? 'site refresh callback fired — still curl the site footer refresh URL to confirm removal'
              : 'site refresh callback did NOT fire — curl the website footer refresh URL to clear the temporary badge')
          data = outcome
          break
        }
        case 'source_tags': {
          const names = args.tags
          if (!Array.isArray(names) || names.length === 0 || names.length > 10
            || names.some(name => typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100)) {
            throw new Error('backlinks source_tags requires a tags array of 1-10 non-empty names.')
          }
          const { canonical, dropped } = normalizeControlledAgentTags(names as string[])
          const sourceId = readId(args, 'sourceId')
          if (canonical.length === 0) {
            summary = `no controlled tags recognized (dropped: ${dropped.join(', ')})`
            data = { sourceId, attached: [], replaced: [], dropped }
            break
          }
          const outcome = await ctx.backlinks.tagSource(sourceId, canonical, exec.signal)
          summary = `tags ${canonical.join(', ')} attached to source ${sourceId}`
            + (dropped.length > 0 ? ` (dropped: ${dropped.join(', ')})` : '')
          data = { ...outcome, ...(dropped.length > 0 ? { dropped: [...(outcome.dropped ?? []), ...dropped] } : {}) }
          break
        }
        case 'mailbox_create': {
          const localPart = readNonEmpty(args, 'localPart')
          if (!/^[a-z0-9][a-z0-9._-]*$/iu.test(localPart)) {
            throw new Error('backlinks localPart may contain only letters, digits, dots, underscores, and dashes.')
          }
          const address = await ctx.backlinks.createMailbox({
            localPart,
            domain: readNonEmpty(args, 'domain'),
          }, exec.signal)
          summary = address.email
          data = address
          break
        }
        case 'mail_wait': {
          const email = readNonEmpty(args, 'mailEmail')
          const waitTimeoutMs = args.waitTimeoutMs === undefined ? 120_000 : Number(args.waitTimeoutMs)
          if (!Number.isSafeInteger(waitTimeoutMs) || waitTimeoutMs <= 0) {
            throw new Error('backlinks waitTimeoutMs must be a positive integer.')
          }
          const subjectContains = readOptionalString(args, 'subjectContains')
          const fromContains = readOptionalString(args, 'fromContains')
          const mail = await ctx.backlinks.pollMail(
            { email },
            {
              ...(subjectContains === undefined ? {} : { subjectContains }),
              ...(fromContains === undefined ? {} : { fromContains }),
              timeoutMs: waitTimeoutMs,
              intervalMs: 5_000,
            },
            exec.signal,
          )
          summary = mail === null ? 'no matching mail before timeout' : (mail.subject || 'mail received')
          data = mail ?? { timedOut: true }
          break
        }
        default:
          return assertNever(action, `backlinks action must be one of ${ACTIONS.join(', ')}.`)
      }
      return { action, summary, data: data as never }
    },
    presentCall: presentBacklinksCall,
    presentResult: presentBacklinksResult,
  }))
}
