/**
 * Browser-safe and Host-shared data structures for the backlinks capability seam.
 */

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue }

/** Exhaustiveness helper for closed discriminated unions. */
export function assertNever(_value: never, message: string): never {
  throw new Error(message)
}

/** One publish batch with per-status counts. */
export interface BacklinkBatchSummary {
  readonly id: number
  readonly name: string
  readonly websiteId: number
  readonly websiteName: string
  readonly websiteHost: string
  readonly plannedAt: string
  readonly counts: {
    readonly pending: number
    readonly executed: number
    readonly skipped: number
    readonly failed: number
    readonly total: number
  }
  /** True while an agent lease is actively executing this batch's items. */
  readonly executing: boolean
}

/** One executable plan item: the target site and its current state. */
export interface BacklinkBatchItem {
  readonly id: number
  readonly sourceId: number
  readonly sourceName: string
  readonly sourceUrl: string
  readonly sourceHost: string
  readonly submitUrl: string | null
  readonly sourceNotes: string | null
  readonly category: string | null
  readonly tags: readonly string[]
  readonly paymentType: string
  readonly linkType: string
  readonly status: string
  readonly failureMode: string | null
  readonly failureReason: string | null
  /** Public URL of an existing publish record; non-null means already published. */
  readonly publishedUrl: string | null
  /** Existing publish status (submitted/live/...); submitted or live means already published. */
  readonly publishStatus: string | null
  readonly plannedAt: string
}

/** An active anchor/target pair the promoted website offers for form filling. */
export interface BacklinkWebsiteAnchor {
  readonly id: number
  readonly anchorText: string
  readonly targetUrl: string
}

/** Canonical 8 placement-mechanism categories shared with Supermanager. */
export const CANONICAL_BACKLINK_CATEGORIES = [
  '评论',
  '导航站',
  '论坛',
  '博客',
  '个人主页',
  '游戏站',
  '工具站',
  '内容站',
] as const

export type CanonicalBacklinkCategory = (typeof CANONICAL_BACKLINK_CATEGORIES)[number]
export type ClassificationConfidence = 'high' | 'medium' | 'low'
export type BacklinkLinkType = 'dofollow' | 'nofollow'
export type BacklinkPaymentType = 'free' | 'paid' | 'exchange'

export interface BacklinkTagGroupSpec {
  readonly key: string
  readonly label: string
  readonly exclusive: boolean
  readonly tags: readonly string[]
}

export const CONTROLLED_AGENT_TAG_GROUPS: readonly BacklinkTagGroupSpec[] = [
  { key: 'review', label: '审核时效', exclusive: true, tags: ['即时上线', '需审核'] },
  { key: 'badge', label: '徽标要求', exclusive: true, tags: ['免徽章', '要徽章'] },
  { key: 'link_type', label: '链接属性', exclusive: true, tags: ['dofollow', 'nofollow'] },
  { key: 'auth', label: '登录门槛', exclusive: true, tags: ['免登录', '邮箱注册', '谷歌登录', '需人工登录'] },
  { key: 'availability', label: '费用与可用性', exclusive: true, tags: ['免费', '付费', '死链失效', '无可用入口'] },
  { key: 'traits', label: '风控与留链特征', exclusive: false, tags: ['可复用', '有盾', '带验证码', '表单直填Website', '正文嵌链'] },
] as const

export const CONTROLLED_AGENT_TAGS: readonly string[] = CONTROLLED_AGENT_TAG_GROUPS.flatMap(g => g.tags)
const CONTROLLED_AGENT_TAG_SET = new Set<string>(CONTROLLED_AGENT_TAGS)
const EXCLUSIVE_GROUP_BY_TAG = new Map<string, readonly string[]>()
for (const group of CONTROLLED_AGENT_TAG_GROUPS) {
  if (!group.exclusive) continue
  for (const tag of group.tags) EXCLUSIVE_GROUP_BY_TAG.set(tag, group.tags)
}

const AGENT_TAG_SYNONYMS: Readonly<Record<string, string>> = {
  即时上线: '即时上线',
  即时生效: '即时上线',
  即时发布: '即时上线',
  即时公开: '即时上线',
  秒过: '即时上线',
  免审核: '即时上线',
  免审: '即时上线',
  需审核: '需审核',
  待审核: '需审核',
  需要审核: '需审核',
  免徽章: '免徽章',
  无需徽章: '免徽章',
  免反链: '免徽章',
  要徽章: '要徽章',
  需徽章: '要徽章',
  要反链: '要徽章',
  互换: '要徽章',
  dofollow: 'dofollow',
  nofollow: 'nofollow',
  免登录: '免登录',
  免注册: '免登录',
  邮箱注册: '邮箱注册',
  需注册: '邮箱注册',
  谷歌登录: '谷歌登录',
  需google登录: '谷歌登录',
  需人工登录: '需人工登录',
  需登录: '需人工登录',
  要登录: '需人工登录',
  需人工: '需人工登录',
  免费: '免费',
  付费: '付费',
  死链失效: '死链失效',
  死链: '死链失效',
  已下线: '死链失效',
  失效: '死链失效',
  不可用: '死链失效',
  无法访问: '死链失效',
  '404错误': '死链失效',
  无可用入口: '无可用入口',
  无评论区: '无可用入口',
  评论关闭: '无可用入口',
  no_form: '无可用入口',
  可复用: '可复用',
  有盾: '有盾',
  带验证码: '带验证码',
  has_captcha: '带验证码',
  表单直填website: '表单直填Website',
  正文嵌链: '正文嵌链',
}

export function normalizeControlledAgentTags(rawTags: readonly string[]): {
  readonly canonical: readonly string[]
  readonly dropped: readonly string[]
} {
  const chosen: string[] = []
  const dropped: string[] = []
  const droppedSeen = new Set<string>()
  for (const raw of rawTags) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const mapped = CONTROLLED_AGENT_TAG_SET.has(trimmed)
      ? trimmed
      : AGENT_TAG_SYNONYMS[trimmed.toLowerCase()]
    if (!mapped) {
      if (!droppedSeen.has(trimmed)) {
        droppedSeen.add(trimmed)
        dropped.push(trimmed)
      }
      continue
    }
    const siblings = EXCLUSIVE_GROUP_BY_TAG.get(mapped)
    if (siblings) {
      for (let i = chosen.length - 1; i >= 0; i -= 1) {
        if (siblings.includes(chosen[i]!) && chosen[i] !== mapped) {
          chosen.splice(i, 1)
        }
      }
    }
    if (!chosen.includes(mapped)) chosen.push(mapped)
  }
  return { canonical: chosen, dropped }
}

export function hasStrongCommentUrlEvidence(url: string | undefined | null): boolean {
  if (!url) return false
  return /(?:#comment-\d+|#comments(?:$|[^\w-])|\/comment-page-\d+|#respond|\?unapproved=\d+|[?&](?:showcomment|sc)=\d+|#c\d{10,}|journal_blog_post_id=|route=journal3(?:%2f|\/)blog)/iu.test(
    url,
  )
}

export function guardAgentCategory(
  category: string | undefined,
  publicUrl: string | undefined,
): { readonly category: string | undefined; readonly correctedFrom: string | null } {
  const trimmed = category?.trim()
  if (!trimmed) return { category: undefined, correctedFrom: null }
  if ((trimmed === '博客' || trimmed === '内容站') && hasStrongCommentUrlEvidence(publicUrl)) {
    return { category: '评论', correctedFrom: trimmed }
  }
  return { category: trimmed, correctedFrom: null }
}

export function classifyRelLinkType(relAttr: string | null | undefined): BacklinkLinkType {
  const tokens = (relAttr ?? '')
    .toLowerCase()
    .split(/\s+/u)
    .filter(Boolean)
  if (tokens.includes('nofollow') || tokens.includes('ugc') || tokens.includes('sponsored')) {
    return 'nofollow'
  }
  return 'dofollow'
}

export interface BacklinkBatchTaxonomy {
  readonly categories: readonly string[]
  readonly canonicalCategories: readonly string[]
  readonly tagGroups: readonly BacklinkTagGroupSpec[]
}

/** Batch detail: everything an executor needs before claiming. */
export interface BacklinkBatchDetail {
  readonly batch: BacklinkBatchSummary
  readonly website: {
    readonly id: number
    readonly name: string
    readonly siteUrl: string
    readonly siteHost: string
    readonly shortDescription?: string
    readonly longDescription?: string
    readonly logoUrl?: string
    readonly screenshotUrl?: string
    readonly keyFeatures?: string
    readonly pricingType?: string
  }
  readonly anchors: readonly BacklinkWebsiteAnchor[]
  readonly items: readonly BacklinkBatchItem[]
  readonly taxonomy?: BacklinkBatchTaxonomy
}

/** A granted lease plus the claimed items' payloads. */
export interface BacklinkLeaseClaim {
  readonly leaseId: number
  readonly leaseExpiresAt: string
  readonly items: readonly BacklinkBatchItem[]
}

/** Renewed lease window. */
export interface BacklinkHeartbeat {
  readonly leaseId: number
  readonly leaseExpiresAt: string
}

export interface BacklinkResultMetadata {
  readonly category?: string
  readonly classificationConfidence?: ClassificationConfidence
  readonly classificationReason?: string
  readonly linkType?: BacklinkLinkType
  readonly paymentType?: BacklinkPaymentType
  readonly discoveredSubmitUrl?: string
}

/** Agent-reported item outcome (closed union). */
export type BacklinkItemResult =
  | ({ readonly status: 'live'; readonly publicUrl: string; readonly anchorText: string; readonly targetUrl: string; readonly evidence?: string } & BacklinkResultMetadata)
  | ({ readonly status: 'submitted'; readonly publicUrl?: string; readonly anchorText: string; readonly targetUrl: string; readonly evidence?: string } & BacklinkResultMetadata)
  | ({ readonly status: 'failed'; readonly failureMode: 'retryable' | 'manual_required'; readonly failureReason: string; readonly evidence?: string } & Omit<BacklinkResultMetadata, 'linkType'>)
  | ({ readonly status: 'skipped'; readonly skipReason: string } & Omit<BacklinkResultMetadata, 'linkType'>)

/** Server-side effect of one reported result. */
export interface BacklinkItemOutcome {
  readonly itemStatus: 'executed' | 'failed' | 'skipped'
  readonly publishRecordId: number | null
}

/** Badge name and HTML for one reciprocal footer badge. */
export interface BacklinkBadgeInput {
  readonly name: string
  readonly html: string
  readonly isActive?: boolean
}

/** Reciprocal badge creation effect. */
export interface BacklinkBadgeResult {
  readonly backlinkId: number
  readonly callbackTriggered: boolean
}

/** Temporary reciprocal badge removal effect. */
export interface BacklinkBadgeRemoveResult {
  readonly backlinkId: number
  readonly deleted: boolean
  readonly callbackTriggered: boolean
}

function findOpeningTagEnd(html: string, startAfterTagName: number): number {
  let quote: '"' | "'" | null = null
  for (let i = startAfterTagName; i < html.length; i += 1) {
    const ch = html[i]!
    if (quote !== null) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '>') return i
  }
  return -1
}

function rewriteAnchorOpeningTag(rawTag: string): string {
  const prefix = rawTag.slice(0, 2)
  const innerEnd = rawTag.length - 1
  const keptChunks: string[] = []
  let trailingClose = '>'
  let k = 2

  while (k < innerEnd) {
    const wsStart = k
    while (k < innerEnd && /\s/u.test(rawTag[k]!)) k += 1
    if (k >= innerEnd) break
    if (rawTag[k] === '/' && k + 1 === innerEnd) {
      trailingClose = `${rawTag.slice(wsStart, k)}/>`
      break
    }

    const nameStart = k
    while (k < innerEnd && !/[\s=/>]/u.test(rawTag[k]!)) k += 1
    if (k === nameStart) {
      keptChunks.push(rawTag.slice(wsStart, k + 1))
      k += 1
      continue
    }
    const attrName = rawTag.slice(nameStart, k)
    const afterName = k

    while (k < innerEnd && /\s/u.test(rawTag[k]!)) k += 1
    if (k < innerEnd && rawTag[k] === '=') {
      k += 1
      while (k < innerEnd && /\s/u.test(rawTag[k]!)) k += 1
      if (k < innerEnd && (rawTag[k] === '"' || rawTag[k] === "'")) {
        const q = rawTag[k]!
        k += 1
        while (k < innerEnd && rawTag[k] !== q) k += 1
        if (k < innerEnd && rawTag[k] === q) k += 1
      } else {
        while (k < innerEnd && !/\s/u.test(rawTag[k]!)) {
          if (rawTag[k] === '/' && k + 1 === innerEnd) break
          k += 1
        }
      }
    } else {
      k = afterName
    }

    if (attrName.toLowerCase() !== 'rel') {
      keptChunks.push(rawTag.slice(wsStart, k))
    }
  }

  return `${prefix}${keptChunks.join('')} rel="nofollow"${trailingClose}`
}

/**
 * Forces every `<a ...>` opening tag in reciprocal badge HTML to carry pure `rel="nofollow"`,
 * stripping/overwriting any existing `rel` attribute (`noopener`, `noreferrer`, `dofollow`, etc.).
 */
export function enforceNofollowOnAnchors(html: string): string {
  let out = ''
  let i = 0
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const commentEnd = html.indexOf('-->', i + 4)
      if (commentEnd === -1) {
        out += html.slice(i)
        break
      }
      out += html.slice(i, commentEnd + 3)
      i = commentEnd + 3
      continue
    }

    if (
      html[i] === '<'
      && i + 2 < html.length
      && (html[i + 1] === 'a' || html[i + 1] === 'A')
      && /[\s>/]/u.test(html[i + 2]!)
    ) {
      const tagEnd = findOpeningTagEnd(html, i + 2)
      if (tagEnd === -1) {
        out += html.slice(i)
        break
      }
      out += rewriteAnchorOpeningTag(html.slice(i, tagEnd + 1))
      i = tagEnd + 1
      continue
    }

    out += html[i]!
    i += 1
  }
  return out
}

/** One attached source tag resolution outcome. */
export interface BacklinkTagResult {
  readonly sourceId: number
  readonly attached: readonly { id: number; name: string; created: boolean }[]
  readonly replaced?: readonly string[]
  readonly dropped?: readonly string[]
}

/** A created mailbox address. */
export interface MailboxAddress {
  readonly email: string
}

/** One received verification mail with its extracted confirmation facts. */
export interface VerificationMail {
  readonly subject: string
  readonly from: string
  readonly text: string
  readonly code: string | null
  readonly link: string | null
  readonly receivedAt: string
}

/** Poll options: match filters plus a bounded wait. */
export interface MailPollOptions {
  readonly subjectContains?: string
  readonly fromContains?: string
  readonly timeoutMs: number
  readonly intervalMs: number
}
