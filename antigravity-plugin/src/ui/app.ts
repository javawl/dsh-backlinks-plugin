import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps'
import type { BacklinkBatchDetail, BacklinkBatchSummary } from '../../../src/shared/backlinks-types.ts'
import type { ConfigSource, PublicSettingsSummary } from '../config-store.ts'
import type { TrackedLeaseSnapshot } from '../lease-keeper.ts'
import type { DashboardPayload } from '../mcp-server.ts'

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
  canMessage: boolean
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
  canMessage: false,
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing DOM element #${id}`)
  return el as T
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

function buildPublishPrompt(batchIds: readonly number[]): string {
  const sorted = [...new Set(batchIds)].sort((a, b) => b - a)
  if (sorted.length === 0) return '/backlink-publish'
  return `/backlink-publish ${sorted.join(' ')}`
    + (sorted.length > 1 ? '\n请按以上批次号顺序依次发布，仅处理这些批次。' : '')
}

function showBanner(message: string, tone: 'info' | 'success' | 'error' = 'info'): void {
  const banner = byId<HTMLDivElement>('live-status')
  banner.dataset.tone = tone
  banner.textContent = message
  banner.hidden = false
}

function clearBanner(): void {
  const banner = byId<HTMLDivElement>('live-status')
  banner.hidden = true
  banner.textContent = ''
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

function hydrateSettingsInputs(settings: PublicSettingsSummary): void {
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

function renderBatches(
  batches: readonly BacklinkBatchSummary[],
  onToggleSelect: (batchId: number, checked: boolean) => void,
  onToggleDetail: (batchId: number) => void,
  onDispatch: (batchIds: readonly number[], target: 'new' | 'current') => void,
): void {
  const container = byId<HTMLDivElement>('batch-list')
  container.setAttribute('aria-busy', String(state.loading))
  container.replaceChildren()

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

    if (state.canMessage) {
      const btnCurrent = document.createElement('button')
      btnCurrent.type = 'button'
      btnCurrent.className = 'btn btn-secondary btn-sm'
      btnCurrent.disabled = state.busyAction
      btnCurrent.textContent = '在当前会话发布'
      btnCurrent.addEventListener('click', () => {
        onDispatch([batch.id], 'current')
      })
      actions.appendChild(btnCurrent)
    }

    const btnNew = document.createElement('button')
    btnNew.type = 'button'
    btnNew.className = 'btn btn-primary btn-sm'
    btnNew.disabled = state.busyAction
    btnNew.textContent = state.canMessage ? '新建会话发布' : '立即发布批次'
    btnNew.addEventListener('click', () => {
      onDispatch([batch.id], 'new')
    })
    actions.appendChild(btnNew)

    card.appendChild(actions)
    container.appendChild(card)
  }
}

const app = new App({ name: 'Backlinks Batch Console', version: '1.0.0' }, {})

function applyPayload(payload: DashboardPayload): void {
  state.dashboard = payload
  state.loading = false

  if (payload.initialTab) {
    setTab(payload.initialTab)
  }

  // Prune selections for batches no longer present
  const validIds = new Set(payload.batches.map(b => b.id))
  for (const id of [...state.selectedIds]) {
    if (!validIds.has(id)) state.selectedIds.delete(id)
  }

  renderAll()
}

function renderAll(): void {
  const dashboard = state.dashboard
  const subtitle = byId<HTMLSpanElement>('header-subtitle')
  const countBadge = byId<HTMLSpanElement>('badge-batch-count')
  const configDot = byId<HTMLSpanElement>('badge-config-state')
  const closeBrowserBtn = byId<HTMLButtonElement>('btn-close-browser')
  const unconfiguredCallout = byId<HTMLDivElement>('unconfigured-callout')
  const selectionBar = byId<HTMLDivElement>('selection-bar')
  const selectionSummary = byId<HTMLSpanElement>('selection-summary')
  const btnSelectedCurrent = byId<HTMLButtonElement>('btn-publish-selected-current')
  const btnSelectedNew = byId<HTMLButtonElement>('btn-publish-selected-new')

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
    btnSelectedCurrent.hidden = !state.canMessage
    btnSelectedNew.textContent = state.canMessage ? '新建会话发布选中' : '一键发布选中'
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
  try {
    const res = await app.callServerTool({
      name: 'app_get_dashboard',
      arguments: {},
    })
    if (res.isError) {
      const errText = res.content?.find(c => c.type === 'text')
      showBanner(errText && 'text' in errText ? errText.text : '刷新失败', 'error')
      return
    }
    if (res.structuredContent) {
      applyPayload(res.structuredContent as unknown as DashboardPayload)
    }
  } catch (error) {
    showBanner(`刷新异常：${error instanceof Error ? error.message : String(error)}`, 'error')
  }
}

async function toggleBatchDetail(batchId: number): Promise<void> {
  if (state.details[batchId] !== undefined) {
    delete state.details[batchId]
    renderAll()
    return
  }
  state.loadingDetails[batchId] = true
  renderAll()
  try {
    const res = await app.callServerTool({
      name: 'app_get_batch_detail',
      arguments: { batchId },
    })
    if (!res.isError && res.structuredContent) {
      const payload = res.structuredContent as { detail?: BacklinkBatchDetail }
      if (payload.detail) {
        state.details[batchId] = payload.detail
      }
    } else {
      const errText = res.content?.find(c => c.type === 'text')
      showBanner(errText && 'text' in errText ? errText.text : '获取批次详情失败', 'error')
    }
  } catch (error) {
    showBanner(`获取详情失败：${error instanceof Error ? error.message : String(error)}`, 'error')
  } finally {
    delete state.loadingDetails[batchId]
    renderAll()
  }
}

async function sendPromptToHost(promptText: string, target: 'new' | 'current'): Promise<void> {
  if (state.canMessage) {
    const params = target === 'new'
      ? {
          role: 'user' as const,
          content: [{ type: 'text' as const, text: promptText }],
          _meta: { 'com.google.antigravity/message': { target: 'new' } },
        }
      : {
          role: 'user' as const,
          content: [{ type: 'text' as const, text: promptText }],
        }
    const res = await app.sendMessage(params as never)
    if (res.isError) {
      showBanner('宿主拒绝了发送请求，请切换到会话窗口重试。', 'error')
      return
    }
    showBanner(
      target === 'new'
        ? `已在新会话发起：${promptText.split('\n')[0]}`
        : `已发送到当前会话：${promptText.split('\n')[0]}`,
      'success',
    )
    return
  }

  // Global view fallback
  try {
    await navigator.clipboard?.writeText(promptText)
  } catch {
    // Clipboard may be blocked in strict iframe origins
  }
  showBanner(`全局视图无绑定会话，已为您生成指令（可直接在新对话粘贴）：${promptText.split('\n')[0]}`, 'info')
}

async function dispatchBatches(batchIds: readonly number[], target: 'new' | 'current'): Promise<void> {
  if (state.busyAction || batchIds.length === 0) return
  const sorted = [...new Set(batchIds)].sort((a, b) => b - a)
  const promptText = buildPublishPrompt(sorted)

  state.busyAction = true
  renderAll()
  try {
    if (state.canMessage) {
      await sendPromptToHost(promptText, target)
      for (const id of sorted) state.selectedIds.delete(id)
      return
    }

    const res = await app.callServerTool({
      name: 'app_start_conversation',
      arguments: { batchIds: sorted },
    })
    const payload = (res.structuredContent ?? {}) as {
      started?: boolean
      conversationId?: string | null
      commandText?: string
    }
    if (payload.started) {
      for (const id of sorted) state.selectedIds.delete(id)
      showBanner(
        `已创建专属发布会话${payload.conversationId ? ` (${payload.conversationId})` : ''} 并下发批次 #${sorted.join(', #')}！`,
        'success',
      )
    } else {
      const cmd = payload.commandText ?? promptText
      let copied = false
      try {
        await navigator.clipboard?.writeText(cmd)
        copied = true
      } catch {
        copied = false
      }
      showBanner(
        copied
          ? `已复制发布指令「${cmd.split('\n')[0]}」，请新建对话直接粘贴运行（或在对话右侧 + 面板打开本控制台即可一键直发）。`
          : `请新建对话运行指令：${cmd.split('\n')[0]}（或在对话右侧 + 面板打开本控制台一键直发）。`,
        'info',
      )
    }
  } catch (error) {
    showBanner(`发起批次失败：${error instanceof Error ? error.message : String(error)}`, 'error')
  } finally {
    state.busyAction = false
    renderAll()
  }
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
  byId<HTMLButtonElement>('btn-refresh').addEventListener('click', () => {
    clearBanner()
    void refreshDashboard()
  })
  byId<HTMLButtonElement>('btn-close-browser').addEventListener('click', async () => {
    const btn = byId<HTMLButtonElement>('btn-close-browser')
    btn.disabled = true
    try {
      const res = await app.callServerTool({ name: 'app_close_browser', arguments: {} })
      if (!res.isError && res.structuredContent) {
        applyPayload(res.structuredContent as unknown as DashboardPayload)
        showBanner('外链持久化 Chrome 浏览器已关闭（登录态仍保存在持久 Profile 中）。', 'success')
      }
    } finally {
      btn.disabled = false
    }
  })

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

  // Secret visibility toggles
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
    if (!settingsForm.reportValidity()) return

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

      const res = await app.callServerTool({
        name: 'app_save_settings',
        arguments: args,
      })
      if (res.isError) {
        const errText = res.content?.find(c => c.type === 'text')
        showBanner(errText && 'text' in errText ? errText.text : '保存配置失败', 'error')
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
    void sendPromptToHost('/google-session', 'new')
  })
}

// Register MCP App handlers BEFORE connect() so no initial notification is missed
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

async function boot(): Promise<void> {
  wireDomEvents()
  await app.connect()
  const ctx = app.getHostContext()
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  state.canMessage = Boolean(app.getHostCapabilities()?.message)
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
