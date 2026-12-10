import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { ResolvedPlaywrightConfig } from '../../src/host/browser-playwright/provider.ts'
import type { ResolvedCloudMailConfig } from '../../src/host/cloud-mail/provider.ts'
import type { ResolvedSupermanagerConfig } from '../../src/host/supermanager/provider.ts'

export type ConfigSource = 'plugin' | 'env' | 'dsh-dotenv' | 'default' | 'unset'

export type PublishScopePreset = 'pending' | 'all_unfinished'
export type PublishModePreset = 'smart' | 'all'
export type PublishDockPreset = 'keep' | 'close'
export type WorkerModelPreset = 'inherit' | 'flash' | 'pro' | 'flash_lite'
export type PublishBadgeModePreset = 'verify_only' | 'keep'

export interface PublishPresets {
  readonly scope: PublishScopePreset
  readonly mode: PublishModePreset
  readonly dock: PublishDockPreset
  readonly workerModel: WorkerModelPreset
  readonly badgeMode: PublishBadgeModePreset
}

export interface PersistedPluginSettings {
  supermanagerBaseUrl?: string
  supermanagerToken?: string
  cloudMailBaseUrl?: string
  cloudMailToken?: string
  browserProfileDir?: string
  presets?: Partial<PublishPresets>
}

export interface SettingsUpdateInput {
  supermanagerBaseUrl?: string | null
  supermanagerToken?: string | null
  cloudMailBaseUrl?: string | null
  cloudMailToken?: string | null
  browserProfileDir?: string | null
  presets?: Partial<PublishPresets>
}

export interface PublicSettingsSummary {
  readonly dataDir: string
  readonly settingsFile: string
  readonly presets: PublishPresets
  readonly supermanager: {
    readonly baseUrl: string
    readonly baseUrlSource: ConfigSource
    readonly tokenConfigured: boolean
    readonly tokenSource: ConfigSource
    readonly ready: boolean
  }
  readonly cloudMail: {
    readonly baseUrl: string
    readonly baseUrlSource: ConfigSource
    readonly tokenConfigured: boolean
    readonly tokenSource: ConfigSource
    readonly ready: boolean
  }
  readonly browser: {
    readonly userDataDir: string
    readonly source: ConfigSource
    readonly profileExists: boolean
    readonly screenshotDir: string
  }
}

const DEFAULT_SUPERMANAGER_BASE_URL = 'http://127.0.0.1:3000'
const DEFAULT_CLOUDMAIL_BASE_URL = 'https://mail.screwdom.org/api'
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_BROWSER_TIMEOUT_MS = 8_000

const DEFAULT_PRESETS: PublishPresets = {
  scope: 'pending',
  mode: 'smart',
  dock: 'keep',
  workerModel: 'inherit',
  badgeMode: 'verify_only',
}

function normalizePresets(raw?: Partial<PublishPresets>): PublishPresets {
  return {
    scope: raw?.scope === 'all_unfinished' ? 'all_unfinished' : DEFAULT_PRESETS.scope,
    mode: raw?.mode === 'all' ? 'all' : DEFAULT_PRESETS.mode,
    dock: raw?.dock === 'close' ? 'close' : DEFAULT_PRESETS.dock,
    workerModel:
      raw?.workerModel === 'flash' || raw?.workerModel === 'pro' || raw?.workerModel === 'flash_lite'
        ? raw.workerModel
        : DEFAULT_PRESETS.workerModel,
    badgeMode: raw?.badgeMode === 'keep' ? 'keep' : DEFAULT_PRESETS.badgeMode,
  }
}

export function parseDotEnvText(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const normalized = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed
    const eq = normalized.indexOf('=')
    if (eq <= 0) continue
    const key = normalized.slice(0, eq).trim()
    let val = normalized.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2)
      || (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1)
    }
    if (key.length > 0 && val.length > 0) {
      out[key] = val
    }
  }
  return out
}

export interface ConfigStoreOptions {
  readonly dataDir: string
  readonly env?: NodeJS.ProcessEnv
  readonly homeDir?: string
}

export class ConfigStore {
  readonly dataDir: string
  readonly settingsFile: string
  private readonly env: NodeJS.ProcessEnv
  private readonly homeDir: string

  constructor(options: ConfigStoreOptions) {
    this.dataDir = resolve(options.dataDir)
    this.settingsFile = join(this.dataDir, 'settings.json')
    this.env = options.env ?? process.env
    this.homeDir = options.homeDir ?? homedir()
  }

  private readPersisted(): PersistedPluginSettings {
    if (!existsSync(this.settingsFile)) return {}
    try {
      const parsed = JSON.parse(readFileSync(this.settingsFile, 'utf8')) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
      return parsed as PersistedPluginSettings
    } catch {
      return {}
    }
  }

  private readDshDotEnv(): Record<string, string> {
    const dshHome = this.env.DSH_HOME?.trim() || join(this.homeDir, '.dsh')
    const dotEnvFile = join(dshHome, '.env')
    if (!existsSync(dotEnvFile)) return {}
    try {
      return parseDotEnvText(readFileSync(dotEnvFile, 'utf8'))
    } catch {
      return {}
    }
  }

  private pickValue(
    pluginVal: string | undefined,
    envKey: string,
    dotEnv: Record<string, string>,
    fallback?: string,
  ): { value: string; source: ConfigSource } {
    if (typeof pluginVal === 'string' && pluginVal.trim().length > 0) {
      return { value: pluginVal.trim(), source: 'plugin' }
    }
    const envVal = this.env[envKey]?.trim()
    if (envVal && envVal.length > 0) {
      return { value: envVal, source: 'env' }
    }
    const dotVal = dotEnv[envKey]?.trim()
    if (dotVal && dotVal.length > 0) {
      return { value: dotVal, source: 'dsh-dotenv' }
    }
    if (fallback !== undefined) {
      return { value: fallback, source: 'default' }
    }
    return { value: '', source: 'unset' }
  }

  private resolveBrowserDir(
    persisted: PersistedPluginSettings,
    dotEnv: Record<string, string>,
  ): { userDataDir: string; source: ConfigSource } {
    if (typeof persisted.browserProfileDir === 'string' && persisted.browserProfileDir.trim().length > 0) {
      return { userDataDir: resolve(persisted.browserProfileDir.trim()), source: 'plugin' }
    }
    const fromEnv = this.env.ANTIGRAVITY_BACKLINK_BROWSER_PROFILE?.trim()
      || this.env.DSH_BACKLINK_BROWSER_PROFILE?.trim()
    if (fromEnv && fromEnv.length > 0) {
      return { userDataDir: resolve(fromEnv), source: 'env' }
    }
    const fromDotEnv = dotEnv.DSH_BACKLINK_BROWSER_PROFILE?.trim()
    if (fromDotEnv && fromDotEnv.length > 0) {
      return { userDataDir: resolve(fromDotEnv), source: 'dsh-dotenv' }
    }
    const dshHome = this.env.DSH_HOME?.trim() || join(this.homeDir, '.dsh')
    const existingDshProfile = join(dshHome, 'backlink-browser-profile')
    if (existsSync(existingDshProfile)) {
      return { userDataDir: existingDshProfile, source: 'default' }
    }
    return { userDataDir: join(this.dataDir, 'backlink-browser-profile'), source: 'default' }
  }

  resolveSupermanagerConfig(): ResolvedSupermanagerConfig {
    const persisted = this.readPersisted()
    const dotEnv = this.readDshDotEnv()
    const baseUrl = this.pickValue(
      persisted.supermanagerBaseUrl,
      'SUPERMANAGER_BASE_URL',
      dotEnv,
      DEFAULT_SUPERMANAGER_BASE_URL,
    ).value
    const token = this.pickValue(
      persisted.supermanagerToken,
      'SUPERMANAGER_TOKEN',
      dotEnv,
    ).value
    return {
      baseUrl,
      token,
      requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    }
  }

  resolveCloudMailConfig(): ResolvedCloudMailConfig {
    const persisted = this.readPersisted()
    const dotEnv = this.readDshDotEnv()
    const baseUrl = this.pickValue(
      persisted.cloudMailBaseUrl,
      'CLOUDMAIL_BASE_URL',
      dotEnv,
      DEFAULT_CLOUDMAIL_BASE_URL,
    ).value
    const token = this.pickValue(
      persisted.cloudMailToken,
      'CLOUDMAIL_TOKEN',
      dotEnv,
    ).value
    return {
      baseUrl,
      token,
      requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    }
  }

  resolvePlaywrightConfig(): ResolvedPlaywrightConfig {
    const persisted = this.readPersisted()
    const dotEnv = this.readDshDotEnv()
    const { userDataDir } = this.resolveBrowserDir(persisted, dotEnv)
    const screenshotDir = join(this.dataDir, 'cache', 'backlink-browser', 'screenshots')
    return {
      userDataDir,
      screenshotDir,
      headless: this.env.ANTIGRAVITY_BACKLINK_HEADLESS === '1',
      channel: this.env.ANTIGRAVITY_BACKLINK_BROWSER_CHANNEL?.trim() || 'chrome',
      defaultTimeoutMs: DEFAULT_BROWSER_TIMEOUT_MS,
      windowPosition: '-32000,-32000',
      ignoreDefaultArgs: ['--enable-automation'],
      launchArgs: ['--disable-blink-features=AutomationControlled'],
    }
  }

  getPublicSummary(): PublicSettingsSummary {
    const persisted = this.readPersisted()
    const dotEnv = this.readDshDotEnv()
    const smBase = this.pickValue(
      persisted.supermanagerBaseUrl,
      'SUPERMANAGER_BASE_URL',
      dotEnv,
      DEFAULT_SUPERMANAGER_BASE_URL,
    )
    const smToken = this.pickValue(persisted.supermanagerToken, 'SUPERMANAGER_TOKEN', dotEnv)
    const cmBase = this.pickValue(
      persisted.cloudMailBaseUrl,
      'CLOUDMAIL_BASE_URL',
      dotEnv,
      DEFAULT_CLOUDMAIL_BASE_URL,
    )
    const cmToken = this.pickValue(persisted.cloudMailToken, 'CLOUDMAIL_TOKEN', dotEnv)
    const browserDir = this.resolveBrowserDir(persisted, dotEnv)
    const screenshotDir = join(this.dataDir, 'cache', 'backlink-browser', 'screenshots')

    return {
      dataDir: this.dataDir,
      settingsFile: this.settingsFile,
      presets: normalizePresets(persisted.presets),
      supermanager: {
        baseUrl: smBase.value,
        baseUrlSource: smBase.source,
        tokenConfigured: smToken.value.length > 0,
        tokenSource: smToken.source,
        ready: smBase.value.length > 0 && smToken.value.length > 0,
      },
      cloudMail: {
        baseUrl: cmBase.value,
        baseUrlSource: cmBase.source,
        tokenConfigured: cmToken.value.length > 0,
        tokenSource: cmToken.source,
        ready: cmBase.value.length > 0 && cmToken.value.length > 0,
      },
      browser: {
        userDataDir: browserDir.userDataDir,
        source: browserDir.source,
        profileExists: existsSync(browserDir.userDataDir),
        screenshotDir,
      },
    }
  }

  saveSettings(update: SettingsUpdateInput): PublicSettingsSummary {
    const current = { ...this.readPersisted() }

    const applyField = (key: keyof PersistedPluginSettings, incoming: string | null | undefined) => {
      if (incoming === undefined) return
      if (incoming === null || incoming.trim().length === 0) {
        delete current[key]
      } else {
        current[key] = incoming.trim()
      }
    }

    applyField('supermanagerBaseUrl', update.supermanagerBaseUrl)
    applyField('supermanagerToken', update.supermanagerToken)
    applyField('cloudMailBaseUrl', update.cloudMailBaseUrl)
    applyField('cloudMailToken', update.cloudMailToken)
    applyField('browserProfileDir', update.browserProfileDir)
    if (update.presets !== undefined) {
      current.presets = normalizePresets({
        ...current.presets,
        ...update.presets,
      })
    }

    mkdirSync(dirname(this.settingsFile), { recursive: true, mode: 0o700 })
    const tmpFile = `${this.settingsFile}.tmp.${process.pid}.${Date.now()}`
    writeFileSync(tmpFile, `${JSON.stringify(current, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(tmpFile, 0o600)
    } catch {
      // Windows or restricted FS may ignore POSIX mode bits
    }
    renameSync(tmpFile, this.settingsFile)
    return this.getPublicSummary()
  }
}
