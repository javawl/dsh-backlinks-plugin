/**
 * Tracks deterministic runtime facts per batch item / source host during an
 * active MCP session so `item_result` can auto-fill verified linkType,
 * paymentType, and controlled Agent tags without relying solely on LLM recall.
 */

import type {
  BacklinkBatchItem,
  BacklinkItemResult,
  BacklinkLinkType,
} from '../../src/shared/backlinks-types.ts'
import { normalizeControlledAgentTags } from '../../src/shared/backlinks-types.ts'

export interface TrackedItemRef {
  readonly itemId: number
  readonly sourceId: number
  readonly sourceHost: string
}

interface HostRuntimeSignals {
  usedBadge: boolean
  usedMailbox: boolean
  detectedLinkType?: BacklinkLinkType
}

function normalizeHost(raw: string): string {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return ''
  try {
    const parsed = new URL(/^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`)
    return parsed.hostname.toLowerCase().replace(/^www\./u, '')
  } catch {
    return trimmed.replace(/^www\./u, '')
  }
}

function extractHostsFromHtmlOrText(text: string): string[] {
  const hosts = new Set<string>()
  const urlMatches = text.match(/https?:\/\/[^\s"'<>)]+/giu) ?? []
  for (const raw of urlMatches) {
    const host = normalizeHost(raw)
    if (host) hosts.add(host)
  }
  return [...hosts]
}

export class ItemRunTracker {
  private readonly itemsById = new Map<number, TrackedItemRef>()
  private readonly signalsByHost = new Map<string, HostRuntimeSignals>()

  registerItems(items: readonly BacklinkBatchItem[]): void {
    for (const item of items) {
      const sourceHost = normalizeHost(item.sourceHost)
      this.itemsById.set(item.id, {
        itemId: item.id,
        sourceId: item.sourceId,
        sourceHost,
      })
    }
  }

  getItem(itemId: number): TrackedItemRef | undefined {
    return this.itemsById.get(itemId)
  }

  private touchHost(host: string): HostRuntimeSignals | undefined {
    const clean = normalizeHost(host)
    if (!clean) return undefined
    let entry = this.signalsByHost.get(clean)
    if (!entry) {
      entry = { usedBadge: false, usedMailbox: false }
      this.signalsByHost.set(clean, entry)
    }
    return entry
  }

  recordBadgeHtml(html: string): void {
    for (const host of extractHostsFromHtmlOrText(html)) {
      const entry = this.touchHost(host)
      if (entry) entry.usedBadge = true
    }
  }

  recordVerificationMail(from: string, link: string | null): void {
    const fromDomainMatch = /@([a-z0-9.-]+\.[a-z]{2,})/iu.exec(from)
    if (fromDomainMatch?.[1]) {
      const entry = this.touchHost(fromDomainMatch[1])
      if (entry) entry.usedMailbox = true
    }
    if (link) {
      const entry = this.touchHost(link)
      if (entry) entry.usedMailbox = true
    }
  }

  recordDetectedLinkType(pageUrl: string, linkType: BacklinkLinkType): void {
    const entry = this.touchHost(pageUrl)
    if (entry) entry.detectedLinkType = linkType
  }

  getSignalsForItem(itemId: number): HostRuntimeSignals | undefined {
    const ref = this.itemsById.get(itemId)
    if (!ref) return undefined
    const direct = this.signalsByHost.get(ref.sourceHost)
    if (direct) return direct
    // Also match apex domain if mail/badge came from subdomain or vice versa
    const parts = ref.sourceHost.split('.')
    if (parts.length > 2) {
      return this.signalsByHost.get(parts.slice(-2).join('.'))
    }
    return undefined
  }

  /**
   * Enrich an outgoing `BacklinkItemResult` with deterministic browser/tool
   * signals (e.g. measured `linkType`, inferred `paymentType: 'exchange'`).
   */
  enrichResult(itemId: number, result: BacklinkItemResult): BacklinkItemResult {
    const signals = this.getSignalsForItem(itemId)
    if (!signals) return result

    if (result.status === 'live' || result.status === 'submitted') {
      return {
        ...result,
        ...(result.linkType === undefined && signals.detectedLinkType !== undefined
          ? { linkType: signals.detectedLinkType }
          : {}),
        ...(result.paymentType === undefined && signals.usedBadge
          ? { paymentType: 'exchange' as const }
          : {}),
      }
    }
    return result
  }

  /**
   * Derive deterministic controlled Agent tags from the finalized item result
   * and recorded runtime tool signals.
   */
  deriveDeterministicTags(itemId: number, result: BacklinkItemResult): readonly string[] {
    const signals = this.getSignalsForItem(itemId)
    const raw: string[] = []

    if (result.status === 'live' || result.status === 'submitted') {
      raw.push(result.status === 'live' ? '即时上线' : '需审核')
      raw.push('可复用')
      if (result.paymentType === 'paid') {
        raw.push('付费')
      } else {
        raw.push('免费')
        raw.push(signals?.usedBadge || result.paymentType === 'exchange' ? '要徽章' : '免徽章')
      }
      if (result.linkType) {
        raw.push(result.linkType)
      }
      if (signals?.usedMailbox) {
        raw.push('邮箱注册')
      }
    } else if (result.status === 'skipped') {
      if (result.paymentType === 'paid' || /付费|收费|paywall|paid\s+only/iu.test(result.skipReason)) {
        raw.push('付费')
      }
      if (/只认证不添加|反链|徽章|徽标|badge/iu.test(result.skipReason) || signals?.usedBadge) {
        raw.push('要徽章')
      }
      if (/死链|停服|已下线|404|503|无法访问|证书错误/iu.test(result.skipReason)) {
        raw.push('死链失效')
      }
      if (/评论区延迟加载探测后仍不存在|无评论区|无提交入口|关闭评论|无可用入口|无途径携带目标链接/iu.test(result.skipReason)) {
        raw.push('无可用入口')
      }
    } else if (result.status === 'failed') {
      const combined = `${result.failureReason} ${result.evidence ?? ''}`
      if (/cloudflare|turnstile|cf\s*盾|有盾/iu.test(combined)) raw.push('有盾')
      if (/captcha|recaptcha|hcaptcha|验证码|人机验证/iu.test(combined)) raw.push('带验证码')
      if (/谷歌会话|google\s*oauth|google\s*登录/iu.test(combined)) raw.push('谷歌登录')
      if (signals?.usedBadge) raw.push('要徽章')
    }

    return normalizeControlledAgentTags(raw).canonical
  }
}
