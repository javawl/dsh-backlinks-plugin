/**
 * Antigravity Plugin Sidecar Web UI server (`sidecars/backlinks_console/dist/main.mjs`).
 *
 * Powers the persistent `+ -> Plugins -> 外链批次控制台` auxiliary pane and
 * `sidecar://dsh-backlinks/backlinks_console/` pill links, sharing the exact same
 * `settings.json` (`0600`) and Supermanager client as `dist/mcp-server.cjs`, while
 * leveraging Antigravity's built-in `sidecar_sdk` (`agentapi`) to dispatch messages
 * directly into the current conversation or start brand-new conversations with a
 * chosen model tier.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Response, SidecarApp } from 'sidecar_sdk'
import { SupermanagerBatchSource } from '../../src/host/supermanager/provider.ts'
import type { BacklinkBatchSummary } from '../../src/shared/backlinks-types.ts'
import { ConfigStore, type PublishBadgeModePreset, type SettingsUpdateInput, type WorkerModelPreset } from './config-store.ts'
import type { DashboardPayload } from './mcp-server.ts'
import { resolvePluginDataRoot } from './shims/dsh-home-paths.ts'

const currentDir = dirname(fileURLToPath(import.meta.url))

function loadSidecarHtml(): string {
  const candidates = [
    process.env.BACKLINKS_CONSOLE_HTML?.trim(),
    resolve(currentDir, '../../../dist/console.html'),
    resolve(currentDir, '../../dist/console.html'),
    resolve(currentDir, 'console.html'),
  ].filter((p): p is string => Boolean(p && p.length > 0))

  for (const file of candidates) {
    if (existsSync(file)) {
      const raw = readFileSync(file, 'utf8')
      // Inject Antigravity's `/preload.js` before our module script so `window.sidecar` is ready
      return raw.replace(
        '<script type="module">',
        '<script src="/preload.js"></script>\n  <script type="module">',
      )
    }
  }
  return '<!doctype html><html lang="zh-CN"><body><p>Console HTML not found. Run pnpm --dir antigravity-plugin run build.</p></body></html>'
}

const dataDir = resolvePluginDataRoot(process.env)
const configStore = new ConfigStore({ dataDir })
const batchSource = new SupermanagerBatchSource(() => configStore.resolveSupermanagerConfig())

async function collectSidecarDashboard(): Promise<DashboardPayload> {
  const settings = configStore.getPublicSummary()
  let batches: readonly BacklinkBatchSummary[] = []
  let batchError: string | null = null

  if (batchSource.available()) {
    try {
      const fetched = await batchSource.listBatches()
      batches = [...fetched].sort((a, b) => b.id - a.id)
    } catch (error) {
      batchError = error instanceof Error ? error.message : String(error)
    }
  }

  return {
    settings,
    batches,
    batchError,
    activeLeases: [],
    browserRunning: false,
    refreshedAt: new Date().toISOString(),
  }
}

const app = new SidecarApp()

const servePage = () =>
  new Response(loadSidecarHtml(), {
    contentType: 'text/html; charset=utf-8',
    status: 200,
  })

app.page('/', servePage)
app.page('/ui.html', servePage)

app.api('/api/tool', async (body) => {
  const name = typeof body.name === 'string' ? body.name : ''
  const args = (typeof body.arguments === 'object' && body.arguments !== null
    ? body.arguments
    : {}) as Record<string, unknown>

  switch (name) {
    case 'app_get_dashboard': {
      const dashboard = await collectSidecarDashboard()
      return { structuredContent: dashboard }
    }
    case 'app_get_batch_detail': {
      if (!batchSource.available()) {
        return { isError: true, error: '请先在「服务配置」中保存 Supermanager 地址与 Agent Token。' }
      }
      const batchId = Number(args.batchId)
      if (!Number.isSafeInteger(batchId) || batchId <= 0) {
        return { isError: true, error: '无效的批次号。' }
      }
      const detail = await batchSource.getBatch(batchId)
      return { structuredContent: { detail } }
    }
    case 'app_save_settings': {
      const update: SettingsUpdateInput = {
        ...(args.supermanagerBaseUrl !== undefined ? { supermanagerBaseUrl: args.supermanagerBaseUrl as string | null } : {}),
        ...(args.supermanagerToken !== undefined ? { supermanagerToken: args.supermanagerToken as string | null } : {}),
        ...(args.cloudMailBaseUrl !== undefined ? { cloudMailBaseUrl: args.cloudMailBaseUrl as string | null } : {}),
        ...(args.cloudMailToken !== undefined ? { cloudMailToken: args.cloudMailToken as string | null } : {}),
        ...(args.browserProfileDir !== undefined ? { browserProfileDir: args.browserProfileDir as string | null } : {}),
      }
      configStore.saveSettings(update)
      const dashboard = await collectSidecarDashboard()
      return { structuredContent: { ...dashboard, initialTab: 'settings' } }
    }
    case 'app_save_presets': {
      const settings = configStore.saveSettings({
        presets: {
          ...(typeof args.scope === 'string' ? { scope: args.scope as 'pending' | 'all_unfinished' } : {}),
          ...(typeof args.mode === 'string' ? { mode: args.mode as 'smart' | 'all' } : {}),
          ...(typeof args.dock === 'string' ? { dock: args.dock as 'keep' | 'close' } : {}),
          ...(typeof args.workerModel === 'string' ? { workerModel: args.workerModel as WorkerModelPreset } : {}),
          ...(typeof args.badgeMode === 'string' ? { badgeMode: args.badgeMode as PublishBadgeModePreset } : {}),
        },
      })
      return { structuredContent: { presets: settings.presets } }
    }
    case 'app_close_browser': {
      const dashboard = await collectSidecarDashboard()
      return { structuredContent: dashboard }
    }
    default:
      return { isError: true, error: `Unknown sidecar API tool: ${name}` }
  }
}, 'POST')

app.api('/api/start-conversation', async (body) => {
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message) {
    return { isError: true, error: '发布指令不能为空。' }
  }
  const projectId = typeof body.projectId === 'string' && body.projectId.trim().length > 0
    ? body.projectId.trim()
    : app.config.projectId
  const rawModel = typeof body.model === 'string' ? body.model.trim() : ''

  if (rawModel === 'flash' || rawModel === 'pro' || rawModel === 'flash_lite') {
    const result = app.startConversation(message, {
      model: rawModel,
      ...(projectId ? { projectId } : {}),
    })
    return { ok: true, result }
  }

  // When `inherit` is selected, invoke `agentapi new-conversation -- <message>` without `--model`
  // so Antigravity uses the user's configured default model; fall back to `app.startConversation` if needed.
  try {
    const env = { ...process.env }
    if (projectId) env.ANTIGRAVITY_PROJECT_ID = projectId
    const exe = process.env.ANTIGRAVITY_AGENTAPI_EXE?.trim()
    const file = exe || 'agentapi'
    const args = exe ? ['agentapi', 'new-conversation', '--', message] : ['new-conversation', '--', message]
    const out = execFileSync(file, args, { encoding: 'utf8', env })
    const parsed = out.trim() ? (JSON.parse(out) as Record<string, unknown>) : {}
    return { ok: true, result: parsed }
  } catch {
    const result = app.startConversation(message, {
      ...(projectId ? { projectId } : {}),
    })
    return { ok: true, result }
  }
}, 'POST')

void app.run()
