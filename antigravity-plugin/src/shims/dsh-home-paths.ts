/**
 * Lightweight standalone shim for `@deepseek-ai/dsh-home-paths`,
 * routing disposable screenshot caches into the Antigravity plugin data directory
 * (or `~/.dsh/cache` as fallback).
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

export function resolvePluginDataRoot(): string {
  const fromEnv = process.env.ANTIGRAVITY_BACKLINKS_DATA_DIR?.trim() || process.env.PLUGIN_DATA?.trim()
  if (fromEnv && !fromEnv.includes('${')) {
    return fromEnv
  }
  return join(homedir(), '.gemini', 'antigravity', 'plugin-data', 'dsh-backlinks')
}

export function dshCachePath(...segments: string[]): string {
  return join(resolvePluginDataRoot(), 'cache', ...segments)
}

export function dshHomePath(...segments: string[]): string {
  const dshHome = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return join(dshHome, ...segments)
}
