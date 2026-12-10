import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps'
import type { BacklinkBatchDetail, BacklinkBatchSummary } from '../../../src/shared/backlinks-types.ts'
import type {
  ConfigSource,
  PublicSettingsSummary,
  PublishBadgeModePreset,
  PublishDockPreset,
  PublishModePreset,
  PublishPresets,
  PublishScopePreset,
  WorkerModelPreset,
} from '../config-store.ts'
import type { TrackedLeaseSnapshot } from '../lease-keeper.ts'
import type { DashboardPayload } from '../mcp-server.ts'

interface AntigravitySidecarBridge {
  readonly conversationId: string | null
  fetch(url: string, options?: RequestInit): Promise<Response>
  agent: {
    sendMessage(message: string, convId?: string): Promise<Record<string, unknown>>
    startConversation(message: string, title?: string): Promise<Record<string, unknown>>
    getConversationMetadata(conversationId: string): Promise<Record<string, unknown>>
  }
  ui?: {
    toggleConversation?(conversationId: string, options?: Record<string, unknown>): void
    setTabTitle?(title: string | null): void
  }
}

declare global {
  interface Window {
    sidecar?: AntigravitySidecarBridge
  }
}

interface ToolRpcResult {
  readonly isError?: boolean
  readonly error?: string
  readonly content?: ReadonlyArray<{ type: string; text?: string }>
  readonly structuredContent?: Record<string, unknown>
}

interface HostAdapter {
  readonly mode: 'sidecar' | 'mcp-app'
  canSendCurrent(): boolean
  canStartNew(): boolean
  callTool(name: string, args: Record<string, unknown>): Promise<ToolRpcResult>
  sendToCurrent(promptText: string): Promise<{ ok: boolean; error?: string }>
  startNew(promptText: string, model: WorkerModelPreset): Promise<{ ok: boolean; conversationId?: string; error?: string }>
}

interface UiState {
  activeTab: 'batches' | 'settings'
  loading: boolean
  busyAction: boolean
  query: string
  dashboard: DashboardPayload | null
  details: Record<number, BacklinkBatchDetail>
  loadingDetails: Record<number, boolean>
  selectedIds: Set<number>
  settingsDirty: boolean
  presetsHydrated: boolean
  presets: PublishPresets
}

const state: UiState = {
  activeTab: 'batches',
  loading: true,
  busyAction: false,
  query: '',
  dashboard: null,
  details: {},
  loadingDetails: {},
  selectedIds: new Set<number>(),
  settingsDirty: false,
  presetsHydrated: false,
  presets: {
    scope: 'pending',
    mode: 'smart',
    dock: 'keep',
    workerModel: 'inherit',
    badgeMode: 'verify_only',
  },
}

let hostAdapter: HostAdapter | null = null

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing DOM element #${id}`)
  return el as T
}

function detectDarkColor(rawColor: string | undefined): boolean | null {
  if (!rawColor) return null
  const c = rawColor.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c)
  if (hex) {
    const h = hex[1]!
    const r = h.length === 3 ? parseInt(h[0]! + h[0]!, 16) : parseInt(h.slice(0, 2), 16)
    const g = h.length === 3 ? parseInt(h[1]! + h[1]!, 16) : parseInt(h.slice(2, 4), 16)
    const b = h.length === 3 ? parseInt(h[2]! + h[2]!, 16) : parseInt(h.slice(4, 6), 16)
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c)
  if (rgb) {
    const r = Number(rgb[1])
    const g = Number(rgb[2])
    const b = Number(rgb[3])
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128
  }
  return null
}

function extractCreatedConversationId(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined
  const rec = payload as Record<string, unknown>
  if (typeof rec.conversationId === 'string' && rec.conversationId) return rec.conversationId
  if (typeof rec.conversation_id === 'string' && rec.conversation_id) return rec.conversation_id
  if (typeof rec.id === 'string' && rec.id) return rec.id
  const conv = rec.conversation as Record<string, unknown> | undefined
  if (typeof conv?.id === 'string' && conv.id) return conv.id
  const resp = rec.response as Record<string, unknown> | undefined
  if (resp) return extractCreatedConversationId(resp)
  const res = rec.result as Record<string, unknown> | undefined
  if (res) return extractCreatedConversationId(res)
  return undefined
}

function createSidecarAdapter(sidecar: AntigravitySidecarBridge): HostAdapter {
  let cachedProjectId: string | null = null

  const resolveProjectId = async (): Promise<string> => {
    if (cachedProjectId !== null) return cachedProjectId
    if (!sidecar.conversationId) return ''
    try {
      const data = await sidecar.agent.getConversationMetadata(sidecar.conversationId)
      const resp = (data?.response ?? data) as Record<string, unknown> | undefined
      const metaWrap = (resp?.conversationMetadata ?? resp?.conversation_metadata ?? resp) as
        | Record<string, unknown>
        | undefined
      const meta = (metaWrap?.metadata ?? metaWrap) as Record<string, unknown> | undefined
      const pid = (meta?.projectId ?? meta?.project_id) as string | undefined
      if (typeof pid === 'string' && pid.trim().length > 0) {
        cachedProjectId = pid.trim()
        return cachedProjectId
      }
    } catch {
      // Ignore metadata resolution errors
    }
    return ''
  }

  window.addEventListener('message', (event) => {
    if (event.data?.type === 'theme-change') {
      const vars = event.data?.payload?.cssVariables as Record<string, string> | undefined
      const isDark = detectDarkColor(vars?.['--background'])
      if (isDark !== null) {
        document.documentElement.dataset.theme = isDark ? 'dark' : 'light'
      }
    }
  })

  return {
    mode: 'sidecar',
    canSendCurrent: () => Boolean(sidecar.conversationId),
    canStartNew: () => true,
    async callTool(name, args) {
      const resp = await sidecar.fetch('/api/tool', {
        method: 'POST',
        body: JSON.stringify({ name, arguments: args }),
      })
      const json = (await resp.json()) as ToolRpcResult
      if (!resp.ok) {
        return { isError: true, error: json.error ?? `HTTP ${resp.status}` }
      }
      return json
    },
    async sendToCurrent(promptText) {
      if (!sidecar.conversationId) {
        return { ok: false, error: '当前面板未关联活动对话，请使用「新建会话发布」。' }
      }
      const res = await sidecar.agent.sendMessage(promptText, sidecar.conversationId)
      if (res && typeof res.error === 'string' && res.error) {
        return { ok: false, error: res.error }
      }
      return { ok: true }
    },
    async startNew(promptText, model) {
      const projectId = await resolveProjectId()
      const resp = await sidecar.fetch('/api/start-conversation', {
        method: 'POST',
        body: JSON.stringify({
          message: promptText,
          model,
          ...(projectId ? { projectId } : {}),
        }),
      })
      const json = (await resp.json()) as { isError?: boolean; error?: string; result?: Record<string, unknown> }
      if (!resp.ok || json.isError) {
        return { ok: false, error: json.error ?? `HTTP ${resp.status}` }
      }
      if (json.result && typeof json.result.error === 'string' && json.result.error) {
        return { ok: false, error: json.result.error }
      }
      const createdId = extractCreatedConversationId(json.result)
      if (createdId) {
        sidecar.ui?.toggleConversation?.(createdId)
      }
      return { ok: true, ...(createdId ? { conversationId: createdId } : {}) }
    },
  }
}

async function createMcpAppAdapter(): Promise<HostAdapter> {
  const app = new App({ name: 'Backlinks Batch Console', version: '1.0.0' }, {})

  app.ontoolinput = ({ arguments: args }) => {
    if (args && typeof args.tab === 'string' && (args.tab === 'batches' || args.tab === 'settings')) {
      setTab(args.tab)
    }
  }

  app.ontoolresult = (result) => {
    if (!result.isError && result.structuredContent) {
      applyPayload(result.structuredContent as unknown as DashboardPayload)
    }
  }

  app.onhostcontextchanged = (ctx) => {
    if (ctx.theme) applyDocumentTheme(ctx.theme)
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  }

  await app.connect()
  const ctx = app.getHostContext()
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  const canMsg = Boolean(app.getHostCapabilities()?.message)

  return {
    mode: 'mcp-app',
    canSendCurrent: () => canMsg,
    canStartNew: () => canMsg,
    async callTool(name, args) {
      const res = await app.callServerTool({ name, arguments: args })
      return res as unknown as ToolRpcResult
    },
    async sendToCurrent(promptText) {
      const res = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: promptText }],
      })
      return res.isError ? { ok: false, error: '宿主拒绝了消息发送请求。' } : { ok: true }
    },
    async startNew(promptText) {
      const res = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: promptText }],
        _meta: { 'com.google.antigravity/message': { target: 'new' } },
      } as never)
      if (res.isError) return { ok: false, error: '宿主拒绝了新建会话请求。' }
      const meta = (res._meta as Record<string, unknown> | undefined)?.['com.google.antigravity/message'] as
        | { conversationId?: string }
        | undefined
      return { ok: true, ...(meta?.conversationId ? { conversationId: meta.conversationId } : {}) }
    },
  }
}

function sourceLabel(source: ConfigSource, configured: boolean): string {
  if (!configured || source === 'unset') return '未配置'
  switch (source) {
    case 'plugin':
      return '已配置（插件保存）'
    case 'env':
      return '已配置（环境变量）'
    case 'dsh-dotenv':
      return '已配置（~/.dsh/.env）'
    case 'default':
      return '默认'
    default:
      return '已配置'
  }
}

export function buildConfirmedPublishPrompt(
  batchIds: readonly number[],
  presets: PublishPresets,
): string {
  const sorted = [...new Set(batchIds)].filter(id => Number.isSafeInteger(id) && id > 0).sort((a, b) => b - a)
  const scopeText = presets.scope === 'all_unfinished' ? '全部未完成条目' : '仅待发布与可重试条目'
  const modeText = presets.mode === 'all' ? '全部尝试' : '智能匹配'
  const dockText = presets.dock === 'close' ? '结束即关浏览器' : '保留停靠页'
  const badgeModeText = presets.badgeMode === 'keep' ? '认证并添加反链' : '只认证不添加'
  const modelText = presets.workerModel

  const lines = [
    sorted.length > 0 ? `/backlink-publish ${sorted.join(' ')}` : '/backlink-publish',
    `[控制台已确认参数] 范围=${scopeText} | 执行模式=${modeText} | 停靠模式=${dockText} | 反链认证=${badgeModeText} | 子代理模型=${modelText}`,
    sorted.length > 1
      ? '请按以上批次号倒序依次处理，直接按控制台已确认参数认领租约并开始执行（无需再调用 ask_question 弹卡询问）。'
      : '请直接按控制台已确认参数认领租约并开始执行（无需再调用 ask_question 弹卡询问）。',
  ]
  return lines.join('\n')
}

function readToolError(res: ToolRpcResult, fallback: string): string {
  if (typeof res.error === 'string' && res.error) return res.error
  const textBlock = res.content?.find(c => c.type === 'text' && typeof c.text === 'string')
  return textBlock?.text || fallback
}

function showBanner(message: string, tone: 'info' | 'success' | 'error' = 'info'): void {
  const banner = byId<HTMLDivElement>('live-status')
  const textEl = byId<HTMLSpanElement>('live-status-text')
  banner.dataset.tone = tone
  textEl.textContent = message
  banner.hidden = false
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function clearBanner(): void {
  const banner = byId<HTMLDivElement>('live-status')
  const textEl = byId<HTMLSpanElement>('live-status-text')
  banner.hidden = true
  textEl.textContent = ''
}

function setTab(tab: 'batches' | 'settings'): void {
  state.activeTab = tab
  const btnBatches = byId<HTMLButtonElement>('tab-btn-batches')
  const btnSettings = byId<HTMLButtonElement>('tab-btn-settings')
  const panelBatches = byId<HTMLElement>('panel-batches')
  const panelSettings = byId<HTMLElement>('panel-settings')

  btnBatches.setAttribute('aria-selected', String(tab === 'batches'))
  btnSettings.setAttribute('aria-selected', String(tab === 'settings'))
  panelBatches.hidden = tab !== 'batches'
  panelSettings.hidden = tab !== 'settings'
}

function syncPresetControls(): void {
  byId<HTMLSelectElement>('preset-scope').value = state.presets.scope
  byId<HTMLSelectElement>('preset-mode').value = state.presets.mode
  byId<HTMLSelectElement>('preset-dock').value = state.presets.dock
  byId<HTMLSelectElement>('preset-model').value = state.presets.workerModel
  byId<HTMLSelectElement>('preset-badge-mode').value = state.presets.badgeMode
}

function hydrateSettingsInputs(settings: PublicSettingsSummary): void {
  if (!state.presetsHydrated && settings.presets) {
    state.presets = { ...settings.presets }
    state.presetsHydrated = true
    syncPresetControls()
  }

  const smBase = byId<HTMLInputElement>('sm-base-url')
  const smToken = byId<HTMLInputElement>('sm-token')
  const smBadge = byId<HTMLSpanElement>('sm-token-badge')

  const cmBase = byId<HTMLInputElement>('cm-base-url')
  const cmToken = byId<HTMLInputElement>('cm-token')
  const cmBadge = byId<HTMLSpanElement>('cm-token-badge')

  const profileInput = byId<HTMLInputElement>('browser-profile-dir')
  const profileBadge = byId<HTMLSpanElement>('browser-profile-badge')

  if (!state.settingsDirty) {
    smBase.value = settings.supermanager.baseUrl
    smToken.value = ''
    cmBase.value = settings.cloudMail.baseUrl
    cmToken.value = ''
    profileInput.value = settings.browser.source === 'plugin' ? settings.browser.userDataDir : ''
  }

  smToken.placeholder = settings.supermanager.tokenConfigured
    ? '••••••••（已配置，留空保持不变）'
    : '输入 Supermanager Agent 令牌…'
  smBadge.textContent = sourceLabel(settings.supermanager.tokenSource, settings.supermanager.tokenConfigured)
  smBadge.dataset.configured = String(settings.supermanager.tokenConfigured)

  cmToken.placeholder = settings.cloudMail.tokenConfigured
    ? '••••••••（已配置，留空保持不变）'
    : '输入 Cloud-mail API 令牌…'
  cmBadge.textContent = sourceLabel(settings.cloudMail.tokenSource, settings.cloudMail.tokenConfigured)
  cmBadge.dataset.configured = String(settings.cloudMail.tokenConfigured)

  profileInput.placeholder = settings.browser.userDataDir
  profileBadge.textContent = settings.browser.profileExists
    ? `已就绪 (${settings.browser.source})`
    : `首次启动创建 (${settings.browser.source})`
  profileBadge.dataset.configured = String(settings.browser.profileExists)
}

function renderLeases(leases: readonly TrackedLeaseSnapshot[]): void {
  const strip = byId<HTMLDivElement>('lease-strip')
  if (leases.length === 0) {
    strip.hidden = true
    strip.textContent = ''
    return
  }
  strip.hidden = false
  strip.textContent = `活跃租约自动保活中 (${leases.length})：`
    + leases
      .map(l => `Lease #${l.leaseId}（批次 #${l.batchId} · ${l.itemCount} 条 · 心跳 ×${l.heartbeatCount}）`)
      .join(' ｜ ')
}

function createChip(text: string, extraClass?: string): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = extraClass ? `chip ${extraClass}` : 'chip'
  span.textContent = text
  return span
}

async function copyTextSafe(text: string, selectTarget?: HTMLTextAreaElement): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Sandboxed iframe fallback
  }
  try {
    const el = selectTarget ?? (() => {
      const temp = document.createElement('textarea')
      temp.value = text
      temp.style.position = 'fixed'
      temp.style.opacity = '0'
      document.body.appendChild(temp)
      return temp
    })()
    el.focus()
    el.select()
    const copied = document.execCommand('copy')
    if (!selectTarget) el.remove()
    return copied
  } catch {
    return false
  }
}

function openFallbackDialog(commandText: string): void {
  const dialog = byId<HTMLDialogElement>('fallback-dialog')
  const box = byId<HTMLTextAreaElement>('fallback-command-box')
  const copyBtn = byId<HTMLButtonElement>('btn-copy-fallback')
  box.value = commandText
  copyBtn.textContent = '复制指令'
  if (!dialog.open) {
    dialog.showModal()
  }
  box.focus()
  box.select()
}

function renderBatches(
  batches: readonly BacklinkBatchSummary[],
  onToggleSelect: (batchId: number, checked: boolean) => void,
  onToggleDetail: (batchId: number) => void,
  onDispatch: (batchIds: readonly number[], target: 'new' | 'current') => void,
): void {
  const container = byId<HTMLDivElement>('batch-list')
  container.setAttribute('aria-busy', String(state.loading))
  container.replaceChildren()

  const canCurrent = hostAdapter?.canSendCurrent() ?? false
  const canNew = hostAdapter?.canStartNew() ?? false

  const needle = state.query.trim().toLowerCase()
  const filtered = needle === ''
    ? batches
    : batches.filter(batch =>
        batch.websiteHost.toLowerCase().includes(needle)
        || batch.websiteName.toLowerCase().includes(needle)
        || batch.name.toLowerCase().includes(needle)
        || String(batch.id).includes(needle)
        || `#${batch.id}`.includes(needle))

  if (state.loading && state.dashboard === null) {
    const empty = document.createElement('div')
    empty.className = 'empty-state'
    empty.textContent = '正在加载批次数据…'
    container.appendChild(empty)
    return
  }

  if (filtered.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'empty-state'
    empty.textContent = batches.length === 0
      ? '暂无待发布或历史批次。'
      : `没有匹配“${state.query.trim()}”的批次。`
    container.appendChild(empty)
    return
  }

  for (const batch of filtered) {
    const selected = state.selectedIds.has(batch.id)
    const detail = state.details[batch.id]
    const detailLoading = state.loadingDetails[batch.id] === true
    const detailPanelId = `batch-detail-${batch.id}`

    const card = document.createElement('div')
    card.className = 'batch-card'
    card.dataset.selected = String(selected)

    const top = document.createElement('div')
    top.className = 'batch-top'

    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.className = 'batch-check'
    checkbox.id = `select-batch-${batch.id}`
    checkbox.checked = selected
    checkbox.disabled = state.busyAction
    checkbox.setAttribute('aria-label', `选择批次 #${batch.id} ${batch.websiteHost}`)
    checkbox.addEventListener('change', () => {
      onToggleSelect(batch.id, checkbox.checked)
    })

    const expandBtn = document.createElement('button')
    expandBtn.type = 'button'
    expandBtn.className = 'batch-expand-btn'
    expandBtn.setAttribute('aria-expanded', String(detail !== undefined))
    expandBtn.setAttribute('aria-controls', detailPanelId)
    expandBtn.addEventListener('click', () => {
      onToggleDetail(batch.id)
    })

    const titleGroup = document.createElement('div')
    titleGroup.className = 'batch-title-group'

    const title = document.createElement('span')
    title.className = 'batch-title'
    title.textContent = `#${batch.id} ${batch.websiteHost || batch.websiteName}`

    const meta = document.createElement('span')
    meta.className = 'batch-meta'
    meta.textContent = `${batch.name || batch.websiteName} · 共 ${batch.counts.total} 条`
      + (batch.plannedAt ? ` · ${batch.plannedAt.slice(0, 10)}` : '')

    titleGroup.append(title, meta)

    const chips = document.createElement('div')
    chips.className = 'chips'
    if (batch.counts.pending > 0) chips.appendChild(createChip(`待 ${batch.counts.pending}`, 'chip-pending'))
    if (batch.counts.executed > 0) chips.appendChild(createChip(`成 ${batch.counts.executed}`, 'chip-done'))
    if (batch.counts.failed > 0) chips.appendChild(createChip(`败 ${batch.counts.failed}`, 'chip-failed'))
    if (batch.counts.skipped > 0) chips.appendChild(createChip(`跳 ${batch.counts.skipped}`))
    if (batch.executing) {
      const pulse = document.createElement('span')
      pulse.className = 'pulse-dot'
      pulse.title = '执行中'
      chips.appendChild(pulse)
    }

    expandBtn.append(titleGroup, chips)
    top.append(checkbox, expandBtn)
    card.appendChild(top)

    if (detailLoading || detail !== undefined) {
      const itemsWrap = document.createElement('div')
      itemsWrap.className = 'batch-items'
      itemsWrap.id = detailPanelId

      if (detailLoading && detail === undefined) {
        const loadingRow = document.createElement('div')
        loadingRow.className = 'item-row'
        loadingRow.textContent = '加载条目详情中…'
        itemsWrap.appendChild(loadingRow)
      } else if (detail !== undefined) {
        for (const item of detail.items) {
          const row = document.createElement('div')
          row.className = 'item-row'

          const host = document.createElement('span')
          host.className = 'item-host'
          host.textContent = item.sourceHost || item.sourceName
          if (item.category) {
            const cat = document.createElement('span')
            cat.className = 'item-sub'
            cat.textContent = `[${item.category}]`
            host.appendChild(cat)
          }

          const st = document.createElement('span')
          st.className = 'item-status'
          const displayStatus = item.publishStatus || item.status
          st.dataset.status = displayStatus
          st.textContent = item.failureMode
            ? `${displayStatus} (${item.failureMode})`
            : displayStatus

          row.append(host, st)
          itemsWrap.appendChild(row)
        }
      }
      card.appendChild(itemsWrap)
    }

    const actions = document.createElement('div')
    actions.className = 'batch-actions'

    if (canCurrent) {
      const btnCurrent = document.createElement('button')
      btnCurrent.type = 'button'
      btnCurrent.className = 'btn btn-secondary btn-sm'
      btnCurrent.disabled = state.busyAction
      btnCurrent.textContent = '发到当前会话'
      btnCurrent.addEventListener('click', () => {
        onDispatch([batch.id], 'current')
      })
      actions.appendChild(btnCurrent)
    }

    const btnNew = document.createElement('button')
    btnNew.type = 'button'
    btnNew.className = 'btn btn-primary btn-sm'
    btnNew.disabled = state.busyAction
    btnNew.textContent = canNew ? '新建会话发布' : '生成发布指令'
    btnNew.addEventListener('click', () => {
      onDispatch([batch.id], 'new')
    })
    actions.appendChild(btnNew)

    card.appendChild(actions)
    container.appendChild(card)
  }
}

function applyPayload(payload: DashboardPayload): void {
  state.dashboard = payload
  state.loading = false

  if (payload.initialTab) {
    setTab(payload.initialTab)
  }

  const validIds = new Set(payload.batches.map(b => b.id))
  for (const id of [...state.selectedIds]) {
    if (!validIds.has(id)) state.selectedIds.delete(id)
  }

  renderAll()
}

function renderAll(): void {
  const dashboard = state.dashboard
  const subtitle = byId<HTMLSpanElement>('header-subtitle')
  const surfacePill = byId<HTMLSpanElement>('surface-pill')
  const countBadge = byId<HTMLSpanElement>('badge-batch-count')
  const configDot = byId<HTMLSpanElement>('badge-config-state')
  const closeBrowserBtn = byId<HTMLButtonElement>('btn-close-browser')
  const unconfiguredCallout = byId<HTMLDivElement>('unconfigured-callout')
  const selectionBar = byId<HTMLDivElement>('selection-bar')
  const selectionSummary = byId<HTMLSpanElement>('selection-summary')
  const btnSelectedCurrent = byId<HTMLButtonElement>('btn-publish-selected-current')
  const btnSelectedNew = byId<HTMLButtonElement>('btn-publish-selected-new')

  const canCurrent = hostAdapter?.canSendCurrent() ?? false
  const canNew = hostAdapter?.canStartNew() ?? false

  surfacePill.dataset.connected = String(canCurrent || canNew)
  if (hostAdapter?.mode === 'sidecar') {
    surfacePill.textContent = canCurrent
      ? '常驻面板 · 已绑定会话'
      : '常驻面板 · 支持新建会话'
  } else {
    surfacePill.textContent = canCurrent
      ? '已绑定会话 · 一键直发'
      : '只读看板'
  }

  if (!dashboard) {
    subtitle.textContent = '正在同步状态…'
    return
  }

  const smReady = dashboard.settings.supermanager.ready
  const cmReady = dashboard.settings.cloudMail.ready
  const timeText = new Date(dashboard.refreshedAt).toLocaleTimeString()
  subtitle.textContent = `${dashboard.settings.supermanager.baseUrl} · 更新于 ${timeText}`
  countBadge.textContent = String(dashboard.batches.length)
  configDot.dataset.ready = String(smReady && cmReady)
  closeBrowserBtn.hidden = !dashboard.browserRunning
  unconfiguredCallout.hidden = smReady

  if (dashboard.batchError) {
    showBanner(`拉取批次失败：${dashboard.batchError}`, 'error')
  }

  renderLeases(dashboard.activeLeases)
  hydrateSettingsInputs(dashboard.settings)

  const selectedCount = state.selectedIds.size
  selectionBar.hidden = selectedCount === 0
  if (selectedCount > 0) {
    const sorted = [...state.selectedIds].sort((a, b) => b - a)
    selectionSummary.textContent = `已选 ${selectedCount} 个批次（#${sorted.join(', #')}）`
    btnSelectedCurrent.hidden = !canCurrent
    btnSelectedNew.textContent = canNew ? '新建会话发布选中' : '生成选中发布指令'
  }

  renderBatches(
    dashboard.batches,
    (batchId, checked) => {
      if (checked) state.selectedIds.add(batchId)
      else state.selectedIds.delete(batchId)
      renderAll()
    },
    (batchId) => {
      void toggleBatchDetail(batchId)
    },
    (batchIds, target) => {
      void dispatchBatches(batchIds, target)
    },
  )
}

async function refreshDashboard(): Promise<void> {
  if (!hostAdapter) return
  try {
    const res = await hostAdapter.callTool('app_get_dashboard', {})
    if (res.isError) {
      showBanner(readToolError(res, '刷新失败'), 'error')
      return
    }
    if (res.structuredContent) {
      applyPayload(res.structuredContent as unknown as DashboardPayload)
    }
  } catch (error) {
    showBanner(`刷新异常：${error instanceof Error ? error.message : String(error)}`, 'error')
  }
}

async function persistPresets(next: PublishPresets): Promise<void> {
  state.presets = next
  state.presetsHydrated = true
  if (!hostAdapter) return
  try {
    await hostAdapter.callTool('app_save_presets', { ...next })
  } catch {
    // Non-fatal
  }
}

async function toggleBatchDetail(batchId: number): Promise<void> {
  if (!hostAdapter) return
  if (state.details[batchId] !== undefined) {
    delete state.details[batchId]
    renderAll()
    return
  }
  state.loadingDetails[batchId] = true
  renderAll()
  try {
    const res = await hostAdapter.callTool('app_get_batch_detail', { batchId })
    if (!res.isError && res.structuredContent) {
      const payload = res.structuredContent as { detail?: BacklinkBatchDetail }
      if (payload.detail) {
        state.details[batchId] = payload.detail
      }
    } else {
      showBanner(readToolError(res, '获取批次详情失败'), 'error')
    }
  } catch (error) {
    showBanner(`获取详情失败：${error instanceof Error ? error.message : String(error)}`, 'error')
  } finally {
    delete state.loadingDetails[batchId]
    renderAll()
  }
}

async function sendPromptToHost(promptText: string, target: 'new' | 'current'): Promise<boolean> {
  if (!hostAdapter) return false
  const firstLine = promptText.split('\n')[0] ?? promptText

  if (target === 'current') {
    if (!hostAdapter.canSendCurrent()) {
      openFallbackDialog(promptText)
      return false
    }
    const res = await hostAdapter.sendToCurrent(promptText)
    if (!res.ok) {
      showBanner(res.error ?? '发送到当前对话失败。', 'error')
      return false
    }
    showBanner(
      `已发送到当前对话并开始执行：${firstLine}（跑站模型: ${state.presets.workerModel}）`,
      'success',
    )
    return true
  }

  if (!hostAdapter.canStartNew()) {
    openFallbackDialog(promptText)
    return false
  }
  const res = await hostAdapter.startNew(promptText, state.presets.workerModel)
  if (!res.ok) {
    showBanner(res.error ?? '新建会话失败。', 'error')
    return false
  }
  const convNote = res.conversationId ? `（会话 ID: ${res.conversationId.slice(0, 8)}…）` : ''
  showBanner(
    `已新建会话并自动开跑：${firstLine} ${convNote}（模型档位: ${state.presets.workerModel}）`,
    'success',
  )
  return true
}

async function dispatchBatches(batchIds: readonly number[], target: 'new' | 'current'): Promise<void> {
  if (state.busyAction || batchIds.length === 0) return
  const sorted = [...new Set(batchIds)].sort((a, b) => b - a)
  const promptText = buildConfirmedPublishPrompt(sorted, state.presets)

  state.busyAction = true
  renderAll()
  try {
    const sent = await sendPromptToHost(promptText, target)
    if (sent) {
      for (const id of sorted) state.selectedIds.delete(id)
    }
  } catch (error) {
    showBanner(`发送批次指令失败：${error instanceof Error ? error.message : String(error)}`, 'error')
  } finally {
    state.busyAction = false
    renderAll()
  }
}

function wireLightDismissFallback(dialog: HTMLDialogElement): void {
  if ('closedBy' in HTMLDialogElement.prototype) return
  const isOutside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }
  let pressedOutside = false
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutside(e)
  })
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutside(e)) dialog.close()
  })
}

function wireDomEvents(): void {
  byId<HTMLButtonElement>('tab-btn-batches').addEventListener('click', () => {
    setTab('batches')
  })
  byId<HTMLButtonElement>('tab-btn-settings').addEventListener('click', () => {
    setTab('settings')
  })
  byId<HTMLButtonElement>('btn-goto-settings').addEventListener('click', () => {
    setTab('settings')
  })
  byId<HTMLButtonElement>('btn-dismiss-banner').addEventListener('click', () => {
    clearBanner()
  })
  byId<HTMLButtonElement>('btn-refresh').addEventListener('click', () => {
    clearBanner()
    void refreshDashboard()
  })
  byId<HTMLButtonElement>('btn-close-browser').addEventListener('click', async () => {
    if (!hostAdapter) return
    const btn = byId<HTMLButtonElement>('btn-close-browser')
    btn.disabled = true
    try {
      const res = await hostAdapter.callTool('app_close_browser', {})
      if (!res.isError && res.structuredContent) {
        applyPayload(res.structuredContent as unknown as DashboardPayload)
        showBanner('外链持久化 Chrome 浏览器已关闭（登录态仍保存在持久 Profile 中）。', 'success')
      }
    } finally {
      btn.disabled = false
    }
  })

  const readPresetsFromDom = (): PublishPresets => ({
    scope: (byId<HTMLSelectElement>('preset-scope').value as PublishScopePreset) || 'pending',
    mode: (byId<HTMLSelectElement>('preset-mode').value as PublishModePreset) || 'smart',
    dock: (byId<HTMLSelectElement>('preset-dock').value as PublishDockPreset) || 'keep',
    workerModel: (byId<HTMLSelectElement>('preset-model').value as WorkerModelPreset) || 'inherit',
    badgeMode: (byId<HTMLSelectElement>('preset-badge-mode').value as PublishBadgeModePreset) || 'verify_only',
  })

  for (const id of ['preset-scope', 'preset-mode', 'preset-dock', 'preset-model', 'preset-badge-mode']) {
    byId<HTMLSelectElement>(id).addEventListener('change', () => {
      void persistPresets(readPresetsFromDom())
    })
  }

  const searchForm = byId<HTMLFormElement>('search-form')
  const searchInput = byId<HTMLInputElement>('batch-search')
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault()
    state.query = searchInput.value
    renderAll()
  })
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value
    renderAll()
  })

  byId<HTMLButtonElement>('btn-clear-selection').addEventListener('click', () => {
    state.selectedIds.clear()
    renderAll()
  })
  byId<HTMLButtonElement>('btn-publish-selected-current').addEventListener('click', () => {
    void dispatchBatches([...state.selectedIds], 'current')
  })
  byId<HTMLButtonElement>('btn-publish-selected-new').addEventListener('click', () => {
    void dispatchBatches([...state.selectedIds], 'new')
  })

  const fallbackDialog = byId<HTMLDialogElement>('fallback-dialog')
  wireLightDismissFallback(fallbackDialog)
  fallbackDialog.addEventListener('close', () => {
    fallbackDialog.returnValue = ''
  })
  byId<HTMLButtonElement>('btn-copy-fallback').addEventListener('click', async () => {
    const box = byId<HTMLTextAreaElement>('fallback-command-box')
    const btn = byId<HTMLButtonElement>('btn-copy-fallback')
    const ok = await copyTextSafe(box.value, box)
    btn.textContent = ok ? '已复制！请粘贴到任意对话' : '已全选，请按 Cmd+C 复制'
  })

  const wireSecretToggle = (btnId: string, inputId: string) => {
    const btn = byId<HTMLButtonElement>(btnId)
    const input = byId<HTMLInputElement>(inputId)
    btn.addEventListener('click', () => {
      const reveal = input.type === 'password'
      input.type = reveal ? 'text' : 'password'
      btn.setAttribute('aria-pressed', String(reveal))
      btn.textContent = reveal ? '隐藏' : '显示'
    })
  }
  wireSecretToggle('btn-toggle-sm-token', 'sm-token')
  wireSecretToggle('btn-toggle-cm-token', 'cm-token')

  const settingsForm = byId<HTMLFormElement>('settings-form')
  settingsForm.addEventListener('input', () => {
    state.settingsDirty = true
  })

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!hostAdapter || !settingsForm.reportValidity()) return

    const saveBtn = byId<HTMLButtonElement>('btn-save-settings')
    saveBtn.disabled = true
    try {
      const smBaseUrl = byId<HTMLInputElement>('sm-base-url').value.trim()
      const smToken = byId<HTMLInputElement>('sm-token').value.trim()
      const cmBaseUrl = byId<HTMLInputElement>('cm-base-url').value.trim()
      const cmToken = byId<HTMLInputElement>('cm-token').value.trim()
      const browserProfileDir = byId<HTMLInputElement>('browser-profile-dir').value.trim()

      const args: Record<string, unknown> = {
        supermanagerBaseUrl: smBaseUrl,
        cloudMailBaseUrl: cmBaseUrl,
        browserProfileDir: browserProfileDir.length > 0 ? browserProfileDir : null,
      }
      if (smToken.length > 0) args.supermanagerToken = smToken
      if (cmToken.length > 0) args.cloudMailToken = cmToken

      const res = await hostAdapter.callTool('app_save_settings', args)
      if (res.isError) {
        showBanner(readToolError(res, '保存配置失败'), 'error')
        return
      }
      state.settingsDirty = false
      if (res.structuredContent) {
        applyPayload(res.structuredContent as unknown as DashboardPayload)
      }
      showBanner('配置已安全保存并即时生效！', 'success')
    } catch (error) {
      showBanner(`保存失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      saveBtn.disabled = false
    }
  })

  byId<HTMLButtonElement>('btn-init-google').addEventListener('click', () => {
    const target = hostAdapter?.canSendCurrent() ? 'current' : 'new'
    void sendPromptToHost('/google-session', target)
  })
}

async function boot(): Promise<void> {
  wireDomEvents()
  if (typeof window.sidecar === 'object' && window.sidecar !== null) {
    hostAdapter = createSidecarAdapter(window.sidecar)
  } else {
    hostAdapter = await createMcpAppAdapter()
  }
  renderAll()

  if (state.dashboard === null) {
    await refreshDashboard()
  }

  setInterval(() => {
    if (!state.busyAction) {
      void refreshDashboard()
    }
  }, 30_000)
}

void boot()
