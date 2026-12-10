/**
 * Lightweight standalone shim for `@deepseek-ai/dsh-home-paths`,
 * routing disposable screenshot caches into the Antigravity plugin data directory
 * (or `~/.dsh/cache` as fallback).
 */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function resolvePluginDataRoot(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.ANTIGRAVITY_BACKLINKS_DATA_DIR?.trim() || env.PLUGIN_DATA?.trim()
  if (fromEnv && !fromEnv.includes('${')) {
    return fromEnv
  }
  const underscoreDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh-backlinks')
  const hyphenDir = join(homedir(), '.gemini', 'antigravity', 'plugin-data', 'dsh-backlinks')
  if (existsSync(hyphenDir) && !existsSync(underscoreDir)) {
    return hyphenDir
  }
  return underscoreDir
}

export function dshCachePath(...segments: string[]): string {
  return join(resolvePluginDataRoot(), 'cache', ...segments)
}

export function dshHomePath(...segments: string[]): string {
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return join(dshHome, ...segments)
}
