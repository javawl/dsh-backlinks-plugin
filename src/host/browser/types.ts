/**
 * Vocabulary for the browser automation capability seam (`ctx.browser`).
 */

import { HarnessError } from '@deepseek-ai/dsh-llm'

export type BrowserCommand =
  | BrowserNavigateCommand
  | BrowserSnapshotCommand
  | BrowserInspectLinksCommand
  | BrowserBringToFrontCommand
  | BrowserClickCommand
  | BrowserFillCommand
  | BrowserSelectCommand
  | BrowserPressCommand
  | BrowserUploadCommand
  | BrowserScreenshotCommand
  | BrowserWaitForCommand
  | BrowserClosePageCommand

export interface BrowserPageAddress {
  readonly page?: string
}

export interface BrowserNavigateCommand extends BrowserPageAddress {
  readonly kind: 'navigate'
  readonly url: string
  readonly waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'
  readonly maxChars?: number
}

export interface BrowserSnapshotCommand extends BrowserPageAddress {
  readonly kind: 'snapshot'
  /** Scope text/aria to a selector; interactive always inspects the whole page. */
  readonly selector?: string
  /** Interactive exposes icon-only controls, sign-in evidence, and click targets. */
  readonly format?: 'text' | 'aria' | 'interactive'
  readonly maxChars?: number
}

export interface BrowserInspectLinksCommand extends BrowserPageAddress {
  readonly kind: 'inspectLinks'
  /** Target website URL or hostname to match against visible `<a href>` links. */
  readonly targetUrl: string
}

export interface BrowserBringToFrontCommand extends BrowserPageAddress {
  readonly kind: 'bringToFront'
}

export interface BrowserClickCommand extends BrowserPageAddress {
  readonly kind: 'click'
  readonly selector: string
}

export interface BrowserFillCommand extends BrowserPageAddress {
  readonly kind: 'fill'
  readonly selector: string
  readonly value: string
}

export interface BrowserSelectCommand extends BrowserPageAddress {
  readonly kind: 'select'
  readonly selector: string
  readonly value: string
}

export interface BrowserPressCommand extends BrowserPageAddress {
  readonly kind: 'press'
  readonly key: string
}

export interface BrowserUploadCommand extends BrowserPageAddress {
  readonly kind: 'upload'
  readonly selector: string
  readonly files: readonly string[]
}

export interface BrowserScreenshotCommand extends BrowserPageAddress {
  readonly kind: 'screenshot'
}

export interface BrowserWaitForCommand extends BrowserPageAddress {
  readonly kind: 'waitFor'
  readonly selector?: string
  readonly url?: string
  readonly timeoutMs?: number
}

export interface BrowserClosePageCommand extends BrowserPageAddress {
  readonly kind: 'closePage'
}

export type BrowserResult =
  | BrowserPageResult
  | BrowserLinksResult
  | BrowserAckedResult
  | BrowserScreenshotResult

export interface InspectedLinkMatch {
  readonly href: string
  readonly text: string
  readonly rel: string
  readonly linkType: 'dofollow' | 'nofollow'
}

export interface BrowserLinksResult {
  readonly kind: 'links'
  readonly page: string
  readonly url: string
  readonly targetHost: string
  readonly matches: readonly InspectedLinkMatch[]
}

export interface BrowserPageResult {
  readonly kind: 'page'
  readonly page: string
  readonly url: string
  readonly title: string
  readonly text: string
  readonly truncated: boolean
  /** The document arrived but had not finished loading when its navigation timed out. */
  readonly stillLoading?: boolean
}

export interface BrowserAckedResult {
  readonly kind: 'acked'
  /** Something the model should know about despite the success, such as a parked page that had to be closed. */
  readonly notice?: string
}

/** The image lives on disk for humans; it is deliberately not carried in the tool result. */
export interface BrowserScreenshotResult {
  readonly kind: 'screenshot'
  readonly path: string
  readonly width: number
  readonly height: number
}

export interface BrowserSession {
  act(command: BrowserCommand, signal?: AbortSignal): Promise<BrowserResult>
  close(): Promise<void>
}

export interface BrowserAutomationProvider {
  readonly id: string
  available(): boolean
  open(signal?: AbortSignal): Promise<BrowserSession>
}

export type BrowserErrorCode =
  | 'BROWSER_DUPLICATE_PROVIDER'
  | 'BROWSER_PROVIDER_CONFIGURED_MISSING'
  | 'BROWSER_PROVIDER_CONFIGURED_UNAVAILABLE'
  | 'BROWSER_PROVIDER_UNAVAILABLE'
  | 'BROWSER_PROVIDER_AMBIGUOUS'
  | 'BROWSER_LAUNCH_FAILED'
  | 'BROWSER_SESSION_CLOSED'
  | 'BROWSER_ABORTED'
  | 'BROWSER_ACTION_FAILED'

export class BrowserError extends HarnessError {}
