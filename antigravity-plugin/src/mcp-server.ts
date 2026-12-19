import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { BacklinkBatchSourceProvider, MailboxProvider } from '../../src/host/backlinks/types.ts'
import { PlaywrightBrowserProvider } from '../../src/host/browser-playwright/provider.ts'
import type { BrowserAutomationProvider } from '../../src/host/browser/types.ts'
import { CloudMailMailbox } from '../../src/host/cloud-mail/provider.ts'
import { SupermanagerBatchSource } from '../../src/host/supermanager/provider.ts'
import {
  CANONICAL_BACKLINK_CATEGORIES,
  CONTROLLED_AGENT_TAGS,
  type BacklinkBatchSummary,
} from '../../src/shared/backlinks-types.ts'
import { ConfigStore, type PublicSettingsSummary } from './config-store.ts'
import { ItemRunTracker } from './item-tracker.ts'
import { LeaseKeeper, type TrackedLeaseSnapshot } from './lease-keeper.ts'
import { resolvePluginDataRoot } from './shims/dsh-home-paths.ts'
import {
  BACKLINKS_ACTIONS,
  BROWSER_ACTIONS,
  BrowserController,
  executeBacklinksAction,
} from './tool-parsers.ts'

export const CONSOLE_RESOURCE_URI = 'ui://dsh-backlinks/console.html'

export interface DashboardPayload {
  readonly initialTab?: 'batches' | 'settings'
  readonly focusBatchId?: number
  readonly settings: PublicSettingsSummary
  readonly batches: readonly BacklinkBatchSummary[]
  readonly batchError: string | null
  readonly activeLeases: readonly TrackedLeaseSnapshot[]
  readonly browserRunning: boolean
  readonly refreshedAt: string
}

export interface CreateBacklinksServerOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
  readonly homeDir?: string
  readonly consoleHtmlPath?: string
  readonly batchSource?: BacklinkBatchSourceProvider
  readonly mailbox?: MailboxProvider
  readonly resolveBrowserProvider?: () => BrowserAutomationProvider
  readonly leaseHeartbeatIntervalMs?: number
}

export interface BacklinksServerInstance {
  readonly mcpServer: McpServer
  readonly configStore: ConfigStore
  readonly leaseKeeper: LeaseKeeper
  readonly browserController: BrowserController
  shutdown(): Promise<void>
}

function resolveCurrentDir(): string {
  if (typeof __dirname === 'string') return __dirname
  const scriptArg = process.argv[1]
  return scriptArg ? dirname(resolve(scriptArg)) : process.cwd()
}

function readConsoleHtml(explicitPath?: string, env: NodeJS.ProcessEnv = process.env): string {
  const overridePath = env.BACKLINKS_CONSOLE_HTML?.trim() || explicitPath
  if (overridePath && existsSync(overridePath)) {
    return readFileSync(overridePath, 'utf8')
  }
  const baseDir = resolveCurrentDir()
  const candidates = [
    resolve(baseDir, 'console.html'),
    resolve(baseDir, '../dist/console.html'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return readFileSync(candidate, 'utf8')
    }
  }
  return '<!doctype html><html lang="zh-CN"><body><p>Console bundle not built yet. Run pnpm --dir antigravity-plugin run build.</p></body></html>'
}

function toolError(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error)
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  }
}

export function createBacklinksMcpServer(options: CreateBacklinksServerOptions): BacklinksServerInstance {
  const env = options.env ?? process.env
  const configStore = new ConfigStore({
    dataDir: options.dataDir,
    env,
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
  })

  const batchSource = options.batchSource
    ?? new SupermanagerBatchSource(() => configStore.resolveSupermanagerConfig())
  const mailbox = options.mailbox
    ?? new CloudMailMailbox(() => configStore.resolveCloudMailConfig())
  const resolveBrowserProvider = options.resolveBrowserProvider
    ?? (() => new PlaywrightBrowserProvider(configStore.resolvePlaywrightConfig()))

  const leaseKeeper = new LeaseKeeper(
    () => batchSource,
    options.leaseHeartbeatIntervalMs === undefined
      ? {}
      : { intervalMs: options.leaseHeartbeatIntervalMs },
  )
  const itemTracker = new ItemRunTracker()
  const browserController = new BrowserController(resolveBrowserProvider, 60_000, (result) => {
    if (result.kind === 'links' && result.matches.length > 0) {
      const preferred = result.matches.some(m => m.linkType === 'dofollow') ? 'dofollow' : 'nofollow'
      itemTracker.recordDetectedLinkType(result.url, preferred)
    }
  })

  const mcpServer = new McpServer(
    {
      name: 'dsh-backlinks',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  )

  const collectDashboard = async (extra?: {
    initialTab?: 'batches' | 'settings'
    focusBatchId?: number
  }): Promise<DashboardPayload> => {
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
      ...(extra?.initialTab === undefined ? {} : { initialTab: extra.initialTab }),
      ...(extra?.focusBatchId === undefined ? {} : { focusBatchId: extra.focusBatchId }),
      settings,
      batches,
      batchError,
      activeLeases: leaseKeeper.listActive(),
      browserRunning: browserController.isRunning(),
      refreshedAt: new Date().toISOString(),
    }
  }

  // 1. UI Resource (`ui://dsh-backlinks/console.html`)
  registerAppResource(
    mcpServer,
    'Backlinks Batch Console',
    CONSOLE_RESOURCE_URI,
    {
      description: 'Interactive backlink batch publishing console and Supermanager / Cloud-mail configuration UI.',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: CONSOLE_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: readConsoleHtml(options.consoleHtmlPath, env),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    }),
  )

  // 2. Entrypoint UI Tool (`open_backlinks_console`)
  registerAppTool(
    mcpServer,
    'open_backlinks_console',
    {
      title: '外链批次控制台',
      description:
        'Open the interactive Backlinks Batch Console & Settings panel (batches list, status counts, item details, one-click batch dispatch, and Supermanager / Cloud-mail token configuration).',
      inputSchema: {
        tab: z
          .enum(['batches', 'settings'])
          .optional()
          .describe('Optional initial tab to open: batches (default) or settings.'),
        batchId: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Optional batch ID to highlight when opening the console.'),
      },
      _meta: {
        ui: {
          resourceUri: CONSOLE_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: '外链批次控制台' },
          ],
        },
      },
    },
    async (args) => {
      try {
        const dashboard = await collectDashboard({
          ...(args.tab === undefined ? {} : { initialTab: args.tab }),
          ...(args.batchId === undefined ? {} : { focusBatchId: args.batchId }),
        })
        const summaryLines = [
          `Backlinks Console ready (${dashboard.batches.length} batches loaded).`,
          `Supermanager: ${dashboard.settings.supermanager.ready ? 'configured' : 'NOT configured'} (${dashboard.settings.supermanager.baseUrl})`,
          `Cloud-mail: ${dashboard.settings.cloudMail.ready ? 'configured' : 'NOT configured'} (${dashboard.settings.cloudMail.baseUrl})`,
          `Persistent Chrome profile: ${dashboard.settings.browser.userDataDir}`,
          ...(dashboard.batchError ? [`Last fetch error: ${dashboard.batchError}`] : []),
        ]
        return {
          content: [{ type: 'text', text: summaryLines.join('\n') }],
          structuredContent: dashboard as unknown as Record<string, unknown>,
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  // 3. Model-facing `backlinks` workflow tool
  mcpServer.registerTool(
    'backlinks',
    {
      title: 'Backlinks Batch & Mailbox Workflow',
      description:
        'Run the backlink publish-batch workflow against Supermanager & Cloud-mail: batch_list → batch_get → batch_claim (grants a lease with automatic background 25s heartbeat) → item_result + source_tags → lease_release; mailbox_create + mail_wait receive verification emails; badge_add installs reciprocal footer badges (automatically forcing pure rel="nofollow" on all <a> tags) and badge_remove deletes temporary badges right after verify-only submission. Never re-submit already published items (publishStatus submitted/live or publishedUrl set), and report unknown submission outcomes as failed + manual_required.',
      inputSchema: {
        action: z
          .enum(BACKLINKS_ACTIONS)
          .describe(`One of ${BACKLINKS_ACTIONS.join(', ')}.`),
        batchId: z.number().int().positive().optional().describe('Batch id for batch_get / batch_claim.'),
        itemIds: z
          .array(z.number().int().positive())
          .optional()
          .describe('Optional explicit plan-item subset for batch_claim; omitted claims pending + retryable.'),
        leaseId: z.number().int().positive().optional().describe('Lease id for lease_heartbeat / lease_release.'),
        itemId: z.number().int().positive().optional().describe('Plan item id for item_result.'),
        websiteId: z.number().int().positive().optional().describe('Website id for badge_add / badge_remove.'),
        backlinkId: z.number().int().positive().optional().describe('Footer backlink id for badge_remove (returned by badge_add).'),
        sourceId: z.number().int().positive().optional().describe('Source id (target site) for source_tags; from batch item sourceId.'),
        status: z
          .enum(['live', 'submitted', 'failed', 'skipped'])
          .optional()
          .describe('item_result status: live, submitted, failed, or skipped.'),
        publicUrl: z.string().optional().describe('Verified public listing URL (required for live).'),
        anchorText: z.string().optional().describe('Anchor text used (live/submitted).'),
        targetUrl: z.string().optional().describe('Target URL used (live/submitted).'),
        evidence: z.string().optional().describe('One-line evidence note stored with the result.'),
        category: z
          .enum(CANONICAL_BACKLINK_CATEGORIES)
          .optional()
          .describe(`Placement-mechanism category (${CANONICAL_BACKLINK_CATEGORIES.join(' / ')}). Pass on every live/submitted item; optional on failed/skipped when observed.`),
        classificationConfidence: z
          .enum(['high', 'medium', 'low'])
          .optional()
          .describe('Confidence for category: high on verified live/submitted placements (allows correcting non-manual legacy category).'),
        classificationReason: z
          .string()
          .optional()
          .describe('Short Chinese rationale for the chosen placement category.'),
        linkType: z
          .enum(['dofollow', 'nofollow'])
          .optional()
          .describe('Measured rel attribute on live public page (auto-filled when backlink_browser inspectLinks was run).'),
        paymentType: z
          .enum(['free', 'paid', 'exchange'])
          .optional()
          .describe('Observed payment model (free, paid, or exchange).'),
        discoveredSubmitUrl: z
          .string()
          .optional()
          .describe('Real submission entry URL discovered during publishing (fills empty submit_url).'),
        failureMode: z
          .enum(['retryable', 'manual_required'])
          .optional()
          .describe('failed classification: retryable or manual_required.'),
        failureReason: z.string().optional().describe('Why the item failed.'),
        skipReason: z.string().optional().describe('Why the item is skipped.'),
        name: z.string().optional().describe('Badge name for badge_add.'),
        tags: z
          .array(z.string())
          .optional()
          .describe(`source_tags: 1-10 controlled Agent tag names (${CONTROLLED_AGENT_TAGS.join(', ')}). Exclusive groups auto-replace conflicting tags; freeform error sentences are dropped.`),
        html: z.string().optional().describe('Badge HTML for badge_add (all <a> tags are automatically forced to pure rel="nofollow").'),
        isActive: z.boolean().optional().describe('Activate the badge immediately (default true).'),
        localPart: z.string().optional().describe('Mailbox local part for mailbox_create.'),
        domain: z.string().optional().describe('Mail domain for mailbox_create (e.g. screwdom.org).'),
        mailEmail: z.string().optional().describe('Mailbox address for mail_wait.'),
        subjectContains: z.string().optional().describe('Subject filter for mail_wait.'),
        fromContains: z.string().optional().describe('Sender filter for mail_wait.'),
        waitTimeoutMs: z.number().int().positive().optional().describe('Total wait bound for mail_wait in ms (default 120000).'),
      },
    },
    async (args, extra) => {
      try {
        const out = await executeBacklinksAction(
          args as Record<string, unknown>,
          { batchSource, mailbox, leaseKeeper, itemTracker },
          extra.signal,
        )
        return {
          content: [{ type: 'text', text: out.text }],
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  // 4. Model-facing `backlink_browser` persistent Chrome tool
  mcpServer.registerTool(
    'backlink_browser',
    {
      title: 'Backlink Persistent Chrome Browser',
      description:
        'Drive the dedicated persistent Chrome profile for backlink publishing and Google OAuth sessions (isolated from the user\'s daily Chrome). Supports named tab refs (`page`) for parallel domain groups, semantic selectors (`role:<role>|<name>`, `label:<text>`, `placeholder:<text>`, `text:<text>`, `frame(<css>)>>`, `xy:<x>,<y>`), `snapshot` with `format=aria|text|interactive` (`interactive` detects icon-only Google sign-in candidates), offscreen operation with `bringToFront` docked tabs (max 3, 24h) for CAPTCHAs/2FA, `closePage`, and `closeBrowser`.',
      inputSchema: {
        action: z
          .enum(BROWSER_ACTIONS)
          .describe(`One of ${BROWSER_ACTIONS.join(', ')}.`),
        page: z
          .string()
          .optional()
          .describe('Tab ref (e.g. "p1" or domain group name). Pass on EVERY command while working a tab in parallel.'),
        url: z
          .string()
          .optional()
          .describe('Absolute http(s) URL for navigate; target URL substring/exact match for waitFor.'),
        targetUrl: z
          .string()
          .optional()
          .describe('Promoted website URL or hostname for inspectLinks (verifies clickable <a href> and extracts dofollow/nofollow rel).'),
        selector: z
          .string()
          .optional()
          .describe('Element addressing: role:<role>|<name>, label:<text>, placeholder:<text>, text:<text>, bare CSS, optionally prefixed frame(<iframe css>)>>; click also accepts xy:<x>,<y>.'),
        format: z
          .enum(['text', 'aria', 'interactive'])
          .optional()
          .describe('Snapshot format: text, aria (roles & names), or interactive (icon-only sign-in candidates, iframes, background images, and click coordinates).'),
        value: z.string().optional().describe('Value for fill; option value for select.'),
        key: z.string().optional().describe('Keyboard key for press, e.g. Enter, End, Tab.'),
        files: z.array(z.string()).optional().describe('Local file paths for upload.'),
        waitUntil: z
          .enum(['load', 'domcontentloaded', 'networkidle'])
          .optional()
          .describe('navigate load state to wait for: load, domcontentloaded (default), or networkidle.'),
        timeoutMs: z.number().int().positive().optional().describe('waitFor timeout in milliseconds.'),
      },
    },
    async (args, extra) => {
      try {
        leaseKeeper.touchActivity()
        const out = await browserController.execute(args as Record<string, unknown>, extra.signal)
        return {
          content: [{ type: 'text', text: out.text }],
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  // 5. App-only tools (`visibility: ["app"]` — hidden from model context)
  mcpServer.registerTool(
    'app_get_dashboard',
    {
      description: 'Fetch live batches, active leases, browser runtime status, and masked configuration summary for the console UI.',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      try {
        const dashboard = await collectDashboard()
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: dashboard as unknown as Record<string, unknown>,
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  mcpServer.registerTool(
    'app_get_batch_detail',
    {
      description: 'Fetch full item details for a single batch in the console UI.',
      inputSchema: {
        batchId: z.number().int().positive(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      try {
        if (!batchSource.available()) {
          throw new Error('请先在「服务配置」中保存 Supermanager 地址与 Agent Token。')
        }
        const detail = await batchSource.getBatch(args.batchId)
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { detail } as unknown as Record<string, unknown>,
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  mcpServer.registerTool(
    'app_save_settings',
    {
      description: 'Persist Supermanager, Cloud-mail, and browser profile settings in 0600 plugin storage without exposing tokens to the model.',
      inputSchema: {
        supermanagerBaseUrl: z.string().nullable().optional(),
        supermanagerToken: z.string().nullable().optional(),
        cloudMailBaseUrl: z.string().nullable().optional(),
        cloudMailToken: z.string().nullable().optional(),
        browserProfileDir: z.string().nullable().optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      try {
        configStore.saveSettings(args)
        const dashboard = await collectDashboard({ initialTab: 'settings' })
        return {
          content: [{ type: 'text', text: 'saved' }],
          structuredContent: dashboard as unknown as Record<string, unknown>,
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  mcpServer.registerTool(
    'app_close_browser',
    {
      description: 'Close the running persistent Chrome browser instance from the console UI.',
      inputSchema: {},
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async () => {
      try {
        await browserController.close()
        const dashboard = await collectDashboard()
        return {
          content: [{ type: 'text', text: 'closed' }],
          structuredContent: dashboard as unknown as Record<string, unknown>,
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  mcpServer.registerTool(
    'app_save_presets',
    {
      description: 'Persist the user\'s preferred publish presets (scope, execution mode, browser dock policy, subagent worker model tier, and reciprocal badge verification mode) across console opens.',
      inputSchema: {
        scope: z.enum(['pending', 'all_unfinished']).optional(),
        mode: z.enum(['smart', 'all']).optional(),
        dock: z.enum(['keep', 'close']).optional(),
        workerModel: z.enum(['inherit', 'flash', 'pro', 'flash_lite']).optional(),
        badgeMode: z.enum(['verify_only', 'keep']).optional(),
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    async (args) => {
      try {
        const settings = configStore.saveSettings({
          presets: {
            ...(args.scope === undefined ? {} : { scope: args.scope }),
            ...(args.mode === undefined ? {} : { mode: args.mode }),
            ...(args.dock === undefined ? {} : { dock: args.dock }),
            ...(args.workerModel === undefined ? {} : { workerModel: args.workerModel }),
            ...(args.badgeMode === undefined ? {} : { badgeMode: args.badgeMode }),
          },
        })
        return {
          content: [{ type: 'text', text: 'saved' }],
          structuredContent: { presets: settings.presets } as unknown as Record<string, unknown>,
        }
      } catch (error) {
        return toolError(error)
      }
    },
  )

  const shutdown = async (): Promise<void> => {
    leaseKeeper.stopAll()
    await browserController.close()
    await mcpServer.close().catch(() => undefined)
  }

  return {
    mcpServer,
    configStore,
    leaseKeeper,
    browserController,
    shutdown,
  }
}

export function resolveDataDirFromArgs(argv: readonly string[], env: NodeJS.ProcessEnv): string {
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=') || arg.startsWith('--data_dir=')) {
      const value = arg.slice(arg.indexOf('=') + 1).trim()
      if (value.length > 0 && !value.includes('${')) {
        return resolve(value)
      }
    }
  }
  return resolve(resolvePluginDataRoot(env))
}

async function runCli(): Promise<void> {
  const dataDir = resolveDataDirFromArgs(process.argv.slice(2), process.env)
  process.env.ANTIGRAVITY_BACKLINKS_DATA_DIR = dataDir

  const instance = createBacklinksMcpServer({ dataDir })
  const transport = new StdioServerTransport()

  let shuttingDown = false
  const handleExit = () => {
    if (shuttingDown) return
    shuttingDown = true
    void instance.shutdown().finally(() => {
      process.exit(0)
    })
  }

  process.once('SIGINT', handleExit)
  process.once('SIGTERM', handleExit)
  process.stdin.once('end', handleExit)

  await instance.mcpServer.connect(transport)
}

const isDirectEntry = (() => {
  if (typeof require !== 'undefined' && typeof module !== 'undefined') {
    return require.main === module
  }
  const entry = process.argv[1]
  return Boolean(entry && (entry.endsWith('mcp-server.cjs') || entry.endsWith('mcp-server.ts')))
})()

if (isDirectEntry) {
  runCli().catch((error) => {
    console.error('[dsh-backlinks mcp-server] fatal:', error)
    process.exit(1)
  })
}
