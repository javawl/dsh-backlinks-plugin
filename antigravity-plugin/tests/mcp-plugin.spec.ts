import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, describe, expect, it } from 'vitest'
import type { BacklinkBadgeInput, BacklinkBatchSourceProvider, MailboxProvider } from '../../src/host/backlinks/types.ts'
import { enforceNofollowOnAnchors } from '../../src/shared/backlinks-types.ts'
import { BrowserError, type BrowserAutomationProvider, type BrowserCommand, type BrowserSession } from '../../src/host/browser/types.ts'
import { ConfigStore } from '../src/config-store.ts'
import { CONSOLE_RESOURCE_URI, createBacklinksMcpServer } from '../src/mcp-server.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function createFakeProviders() {
  let heartbeats = 0
  let released: number[] = []
  const reported: Array<{ itemId: number; status: string; result: unknown }> = []
  const tagged: Array<{ sourceId: number; names: readonly string[] }> = []
  const addedBadges: Array<{ websiteId: number; badge: BacklinkBadgeInput }> = []
  const removedBadges: Array<{ websiteId: number; backlinkId: number }> = []

  const batchSource: BacklinkBatchSourceProvider = {
    id: 'fake-supermanager',
    available: () => true,
    async listBatches() {
      return [
        {
          id: 18,
          name: 'Batch 18',
          websiteId: 3,
          websiteName: 'Demo App',
          websiteHost: 'demo.example.com',
          plannedAt: '2026-12-09T00:00:00Z',
          counts: { pending: 2, executed: 1, skipped: 0, failed: 0, total: 3 },
          executing: false,
        },
      ]
    },
    async getBatch(batchId) {
      return {
        batch: {
          id: batchId,
          name: `Batch ${batchId}`,
          websiteId: 3,
          websiteName: 'Demo App',
          websiteHost: 'demo.example.com',
          plannedAt: '2026-12-09T00:00:00Z',
          counts: { pending: 2, executed: 0, skipped: 0, failed: 0, total: 2 },
          executing: false,
        },
        website: {
          id: 3,
          name: 'Demo App',
          siteUrl: 'https://demo.example.com',
          siteHost: 'demo.example.com',
          shortDescription: 'Fast AI helper',
        },
        anchors: [{ id: 1, anchorText: 'Demo App', targetUrl: 'https://demo.example.com' }],
        items: [
          {
            id: 101,
            sourceId: 501,
            sourceName: 'Dir One',
            sourceUrl: 'https://dir1.example.org',
            sourceHost: 'dir1.example.org',
            submitUrl: 'https://dir1.example.org/submit',
            sourceNotes: null,
            category: '导航站',
            tags: [],
            paymentType: 'free',
            linkType: 'dofollow',
            status: 'pending',
            failureMode: null,
            failureReason: null,
            publishedUrl: null,
            publishStatus: null,
            plannedAt: '2026-12-09T00:00:00Z',
          },
        ],
      }
    },
    async claim(batchId) {
      return {
        leaseId: 777,
        leaseExpiresAt: '2026-12-09T00:30:00Z',
        items: (await this.getBatch(batchId)).items,
      }
    },
    async heartbeat(leaseId) {
      heartbeats += 1
      return {
        leaseId,
        leaseExpiresAt: '2026-12-09T00:45:00Z',
      }
    },
    async release(leaseId) {
      released.push(leaseId)
    },
    async reportItemResult(itemId, result) {
      reported.push({ itemId, status: result.status, result })
      return {
        itemId,
        itemStatus: result.status === 'live' || result.status === 'submitted' ? 'executed' : result.status,
        publishRecordId: 9001,
        batchCompleted: false,
      }
    },
    async addBadge(websiteId, badge) {
      addedBadges.push({ websiteId, badge })
      return {
        backlinkId: 42,
        callbackTriggered: true,
      }
    },
    async removeBadge(websiteId, backlinkId) {
      removedBadges.push({ websiteId, backlinkId })
      return {
        backlinkId,
        deleted: true,
        callbackTriggered: true,
      }
    },
    async tagSource(sourceId, names) {
      tagged.push({ sourceId, names })
      return {
        sourceId,
        attached: names.map((name, i) => ({ id: i + 1, name, created: false })),
      }
    },
  }

  const mailbox: MailboxProvider = {
    id: 'fake-cloud-mail',
    available: () => true,
    async createMailbox({ localPart, domain }) {
      return { email: `${localPart}@${domain}` }
    },
    async pollMail(address) {
      return {
        subject: 'Verify your account',
        from: 'noreply@dir1.example.org',
        text: `Welcome ${address.email}! Code: 482910 https://dir1.example.org/verify?t=abc`,
        code: '482910',
        link: 'https://dir1.example.org/verify?t=abc',
        receivedAt: '2026-12-09T00:05:00Z',
      }
    },
  }

  let openCount = 0
  let simulateDeadOnce = false
  const commands: BrowserCommand[] = []

  const browserProvider: BrowserAutomationProvider = {
    id: 'fake-browser',
    available: () => true,
    async open(): Promise<BrowserSession> {
      openCount += 1
      return {
        async act(cmd) {
          if (simulateDeadOnce) {
            simulateDeadOnce = false
            throw new BrowserError('browser context has been closed', 'BROWSER_SESSION_CLOSED')
          }
          commands.push(cmd)
          if (cmd.kind === 'inspectLinks') {
            return {
              kind: 'links',
              page: cmd.page ?? 'p1',
              url: 'https://dir1.example.org/tools/demo-app',
              targetHost: 'demo.example.com',
              matches: [
                {
                  href: 'https://demo.example.com/',
                  text: 'Demo App',
                  rel: 'noopener',
                  linkType: 'dofollow',
                },
              ],
            }
          }
          if (cmd.kind === 'navigate' || cmd.kind === 'snapshot') {
            return {
              kind: 'page',
              page: cmd.page ?? 'p1',
              url: cmd.kind === 'navigate' ? cmd.url : 'https://dir1.example.org/login',
              title: 'Sign in',
              text: cmd.kind === 'snapshot' && cmd.format === 'interactive'
                ? 'interactive: 2 visible controls\nsign-in candidates: google ×1\n#1 button "Continue with Google" signin=google css=button.g-btn xy=120,80'
                : '[role:link] Demo App -> https://demo.example.com',
              truncated: false,
            }
          }
          return { kind: 'acked' }
        },
        async close() {
          // no-op
        },
      }
    },
  }

  return {
    batchSource,
    mailbox,
    browserProvider,
    getHeartbeats: () => heartbeats,
    getReleased: () => released,
    getReported: () => reported,
    getTagged: () => tagged,
    getAddedBadges: () => addedBadges,
    getRemovedBadges: () => removedBadges,
    getBrowserOpens: () => openCount,
    getBrowserCommands: () => commands,
    triggerDeadSessionOnce: () => {
      simulateDeadOnce = true
    },
  }
}

describe('ConfigStore layered resolution & 0600 persistence', () => {
  it('inherits ~/.dsh/.env and existing ~/.dsh/backlink-browser-profile, then overrides cleanly with 0600 settings.json', () => {
    const fakeHome = makeTempDir('agy-home-')
    const dataDir = makeTempDir('agy-data-')
    const dshDir = join(fakeHome, '.dsh')
    const dshBrowserProfile = join(dshDir, 'backlink-browser-profile')
    mkdirSync(dshBrowserProfile, { recursive: true })
    writeFileSync(
      join(dshDir, '.env'),
      [
        'SUPERMANAGER_BASE_URL="https://sm.from-dotenv.example"',
        'SUPERMANAGER_TOKEN="dotenv-sm-secret"',
        'CLOUDMAIL_TOKEN=dotenv-cm-secret',
      ].join('\n'),
      'utf8',
    )

    const store = new ConfigStore({
      dataDir,
      homeDir: fakeHome,
      env: {},
    })

    const initial = store.getPublicSummary()
    expect(initial.supermanager.baseUrl).toBe('https://sm.from-dotenv.example')
    expect(initial.supermanager.tokenConfigured).toBe(true)
    expect(initial.supermanager.tokenSource).toBe('dsh-dotenv')
    expect(initial.cloudMail.tokenConfigured).toBe(true)
    expect(initial.browser.userDataDir).toBe(dshBrowserProfile)
    expect(initial.browser.profileExists).toBe(true)
    expect(JSON.stringify(initial)).not.toContain('dotenv-sm-secret')

    const updated = store.saveSettings({
      supermanagerBaseUrl: 'https://sm.plugin.example',
      supermanagerToken: 'plugin-sm-secret',
    })
    expect(updated.supermanager.baseUrl).toBe('https://sm.plugin.example')
    expect(updated.supermanager.tokenSource).toBe('plugin')
    expect(store.resolveSupermanagerConfig().token).toBe('plugin-sm-secret')
    expect(store.resolveCloudMailConfig().token).toBe('dotenv-cm-secret')

    const mode = statSync(store.settingsFile).mode & 0o777
    expect(mode).toBe(0o600)
  })
})

describe('Backlinks MCP Server, Auto-Heartbeat, and MCP App Console', () => {
  it('executes full publish batch lifecycle with automatic background lease heartbeats and session recovery', async () => {
    const dataDir = makeTempDir('agy-mcp-')
    const fakes = createFakeProviders()

    const instance = createBacklinksMcpServer({
      dataDir,
      env: {},
      batchSource: fakes.batchSource,
      mailbox: fakes.mailbox,
      resolveBrowserProvider: () => fakes.browserProvider,
      leaseHeartbeatIntervalMs: 40,
    })

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test-host', version: '1.0.0' })

    await Promise.all([
      instance.mcpServer.connect(serverTransport),
      client.connect(clientTransport),
    ])

    try {
      const toolsList = await client.listTools()
      const names = toolsList.tools.map(t => t.name)
      expect(names).toContain('open_backlinks_console')
      expect(names).toContain('backlinks')
      expect(names).toContain('backlink_browser')
      expect(names).toContain('app_get_dashboard')

      const consoleTool = toolsList.tools.find(t => t.name === 'open_backlinks_console')
      expect((consoleTool?._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri).toBe(CONSOLE_RESOURCE_URI)
      const agyUi = consoleTool?._meta?.['com.google.antigravity/ui'] as { entrypoints?: Array<{ type?: string }> } | undefined
      expect(agyUi?.entrypoints).toEqual([{ type: 'aux_pane', title: '外链批次控制台' }])

      const appOnlyTool = toolsList.tools.find(t => t.name === 'app_save_settings')
      expect((appOnlyTool?._meta?.ui as { visibility?: string[] } | undefined)?.visibility).toEqual(['app'])

      // Default badgeMode is verify_only ("只认证不添加")
      expect(instance.configStore.getPublicSummary().presets.badgeMode).toBe('verify_only')

      // Persist execution presets, worker model tier, and badgeMode
      const savePresetsRes = await client.callTool({
        name: 'app_save_presets',
        arguments: { scope: 'all_unfinished', mode: 'all', dock: 'close', workerModel: 'flash', badgeMode: 'keep' },
      })
      expect(savePresetsRes.isError).toBeFalsy()
      expect(instance.configStore.getPublicSummary().presets).toEqual({
        scope: 'all_unfinished',
        mode: 'all',
        dock: 'close',
        workerModel: 'flash',
        badgeMode: 'keep',
      })

      // Reciprocal badge_add forces pure rel="nofollow" on <a> tags, and badge_remove deletes temporary badges
      const badgeAddRes = await client.callTool({
        name: 'backlinks',
        arguments: {
          action: 'badge_add',
          websiteId: 3,
          name: 'Dir One',
          html: '<a href="https://dir1.example.org" target="_blank" rel="noopener noreferrer"><img src="https://dir1.example.org/b.svg" alt="a > b"></a>',
        },
      })
      expect(badgeAddRes.isError).toBeFalsy()
      expect(fakes.getAddedBadges()).toEqual([
        {
          websiteId: 3,
          badge: {
            name: 'Dir One',
            html: '<a href="https://dir1.example.org" target="_blank" rel="nofollow"><img src="https://dir1.example.org/b.svg" alt="a > b"></a>',
          },
        },
      ])

      const badgeRemoveRes = await client.callTool({
        name: 'backlinks',
        arguments: { action: 'badge_remove', websiteId: 3, backlinkId: 42 },
      })
      expect(badgeRemoveRes.isError).toBeFalsy()
      expect(fakes.getRemovedBadges()).toEqual([{ websiteId: 3, backlinkId: 42 }])

      expect(
        enforceNofollowOnAnchors(`<A REL='dofollow' href='https://x.example'>X</A><abbr title="ok">ok</abbr>`),
      ).toBe(`<A href='https://x.example' rel="nofollow">X</A><abbr title="ok">ok</abbr>`)

      // Claim batch -> triggers auto-heartbeat in background
      const claimRes = await client.callTool({
        name: 'backlinks',
        arguments: { action: 'batch_claim', batchId: 18 },
      })
      expect(claimRes.isError).toBeFalsy()

      await new Promise(r => setTimeout(r, 110))
      expect(fakes.getHeartbeats()).toBeGreaterThanOrEqual(2)
      expect(instance.leaseKeeper.listActive().length).toBe(1)

      // Browser interactive snapshot + automatic relaunch when closed
      const nav1 = await client.callTool({
        name: 'backlink_browser',
        arguments: { action: 'navigate', page: 'group-1', url: 'https://dir1.example.org/submit' },
      })
      expect(nav1.isError).toBeFalsy()
      expect(fakes.getBrowserOpens()).toBe(1)

      fakes.triggerDeadSessionOnce()
      const nav2 = await client.callTool({
        name: 'backlink_browser',
        arguments: { action: 'navigate', page: 'group-1', url: 'https://dir1.example.org/login' },
      })
      expect(nav2.isError).toBeFalsy()
      expect(fakes.getBrowserOpens()).toBe(2)

      const snap = await client.callTool({
        name: 'backlink_browser',
        arguments: { action: 'snapshot', page: 'group-1', format: 'interactive' },
      })
      const snapText = (snap.content as Array<{ type: string; text: string }>)[0]?.text ?? ''
      expect(snapText).toContain('sign-in candidates: google ×1')

      // Mailbox create + wait
      const mb = await client.callTool({
        name: 'backlinks',
        arguments: { action: 'mailbox_create', localPart: 'agent01', domain: 'screwdom.org' },
      })
      expect((mb.content as Array<{ text: string }>)[0]?.text).toContain('agent01@screwdom.org')

      const mail = await client.callTool({
        name: 'backlinks',
        arguments: { action: 'mail_wait', mailEmail: 'agent01@screwdom.org', waitTimeoutMs: 5000 },
      })
      expect((mail.content as Array<{ text: string }>)[0]?.text).toContain('482910')

      // Inspect live page links -> automatically captures dofollow linkType for dir1.example.org
      const inspectRes = await client.callTool({
        name: 'backlink_browser',
        arguments: { action: 'inspectLinks', page: 'group-1', targetUrl: 'https://demo.example.com' },
      })
      expect(inspectRes.isError).toBeFalsy()
      expect((inspectRes.content as Array<{ text: string }>)[0]?.text).toContain('[dofollow]')

      // Report item result (with category, auto-enriched linkType, paymentType=exchange from earlier badge_add, and deterministic auto-tags)
      const itemRes = await client.callTool({
        name: 'backlinks',
        arguments: {
          action: 'item_result',
          itemId: 101,
          status: 'live',
          publicUrl: 'https://dir1.example.org/tools/demo-app',
          anchorText: 'Demo App',
          targetUrl: 'https://demo.example.com',
          category: '导航站',
          classificationConfidence: 'high',
          classificationReason: '通过 /submit 提交目录表单上线',
          evidence: '公开详情页已抓取，包含可点击锚文本 Demo App',
        },
      })
      expect(itemRes.isError).toBeFalsy()
      expect(fakes.getReported()[0]).toMatchObject({
        itemId: 101,
        status: 'live',
        result: {
          category: '导航站',
          classificationConfidence: 'high',
          linkType: 'dofollow',
          paymentType: 'exchange',
        },
      })
      // Auto-derived deterministic tags fired right after item_result
      expect(fakes.getTagged()[0]?.names).toEqual(['即时上线', '可复用', '免费', '要徽章', 'dofollow', '邮箱注册'])

      // Explicit source_tags normalizes synonyms, resolves intra-batch exclusive conflicts, and drops unknown noise
      const tagRes = await client.callTool({
        name: 'backlinks',
        arguments: { action: 'source_tags', sourceId: 501, tags: ['免徽章', '有盾', '待审核', '页面超时502'] },
      })
      expect(tagRes.isError).toBeFalsy()
      expect(fakes.getTagged()[1]?.names).toEqual(['免徽章', '有盾', '需审核'])
      expect((tagRes.content as Array<{ text: string }>)[0]?.text).toContain('dropped: 页面超时502')

      // Comment URL guardrail overrides '博客' -> '评论' automatically
      const guardedRes = await client.callTool({
        name: 'backlinks',
        arguments: {
          action: 'item_result',
          itemId: 101,
          status: 'live',
          publicUrl: 'https://dir1.example.org/post-1/#comment-999',
          anchorText: 'Demo App',
          targetUrl: 'https://demo.example.com',
          category: '博客',
          classificationConfidence: 'high',
        },
      })
      expect(guardedRes.isError).toBeFalsy()
      expect(fakes.getReported()[1]).toMatchObject({
        result: { category: '评论' },
      })

      await client.callTool({
        name: 'backlinks',
        arguments: { action: 'lease_release', leaseId: 777 },
      })
      expect(fakes.getReleased()).toEqual([777])
      expect(instance.leaseKeeper.listActive().length).toBe(0)
    } finally {
      await client.close()
      await instance.shutdown()
    }
  })

  it('serves built dist/mcp-server.cjs and dist/console.html over real stdio transport', async () => {
    const dataDir = makeTempDir('agy-stdio-')
    const serverScript = resolve(import.meta.dirname, '../dist/mcp-server.cjs')

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverScript, `--data-dir=${dataDir}`],
    })
    const client = new Client({ name: 'stdio-smoke-client', version: '1.0.0' })

    await client.connect(transport)
    try {
      const resources = await client.listResources()
      expect(resources.resources.some(r => r.uri === CONSOLE_RESOURCE_URI)).toBe(true)

      const htmlRes = await client.readResource({ uri: CONSOLE_RESOURCE_URI })
      const first = htmlRes.contents[0]
      expect(first?.mimeType).toBe('text/html;profile=mcp-app')
      const html = first && 'text' in first ? first.text : ''
      expect(html).toContain('外链批次控制台')
      expect(html).toContain('Backlinks Batch Console')
      expect(html).toContain('[hidden]')
      expect(html).toContain('preset-model')
      expect(html).toContain('preset-badge-mode')
      expect(html).toContain('只认证不添加')
      expect(html).toContain('fallback-dialog')

      const consoleOpen = await client.callTool({
        name: 'open_backlinks_console',
        arguments: {},
      })
      expect(consoleOpen.isError).toBeFalsy()
      expect(consoleOpen.structuredContent).toBeDefined()

      // Verify plugin sidecar manifest & built bundle exist for `+ -> Plugins` menu
      const sidecarManifestPath = resolve(import.meta.dirname, '../sidecars/backlinks_console/sidecar.json')
      const sidecarBundlePath = resolve(import.meta.dirname, '../sidecars/backlinks_console/dist/main.mjs')
      expect(existsSync(sidecarManifestPath)).toBe(true)
      expect(existsSync(sidecarBundlePath)).toBe(true)
      const sidecarJson = JSON.parse(readFileSync(sidecarManifestPath, 'utf8')) as {
        has_web_ui?: boolean
        ui_config?: { views?: Array<{ entrypoint?: string; title?: string }> }
      }
      expect(sidecarJson.has_web_ui).toBe(true)
      expect(sidecarJson.ui_config?.views?.[0]?.entrypoint).toBe('SIDECAR_UI_ENTRYPOINT_AUX_PANE')
    } finally {
      await client.close()
    }
  })
})
