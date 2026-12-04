/**
 * Screenshots are evidence for humans, never model input: they are written to the harness
 * cache instead of travelling inside tool results, and pruned by age so they do not pile up.
 */

import { randomBytes } from 'node:crypto'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const SCREENSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60_000

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const SHOT_FILE = /^shot-[0-9T]+-[0-9a-f]{6}\.png$/u

export interface SavedScreenshot {
  readonly path: string
  readonly width: number
  readonly height: number
}

/** Pixel size read from the PNG header: signature, then the IHDR length and type, then width and height. */
export function pngDimensions(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('screenshot is not a PNG image')
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

export async function saveScreenshot(dir: string, png: Buffer, now: number = Date.now()): Promise<SavedScreenshot> {
  await mkdir(dir, { recursive: true })
  const stamp = new Date(now).toISOString().replace(/[-:.]/gu, '').slice(0, 15)
  const path = join(dir, `shot-${stamp}-${randomBytes(3).toString('hex')}.png`)
  await writeFile(path, png)
  return { path, ...pngDimensions(png) }
}

/** Delete screenshot files older than `maxAgeMs`. Best effort: an unreadable directory or file is skipped. */
export async function pruneScreenshots(
  dir: string,
  now: number = Date.now(),
  maxAgeMs: number = SCREENSHOT_MAX_AGE_MS,
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const cutoff = now - maxAgeMs
  await Promise.all(entries.filter(entry => entry.isFile() && SHOT_FILE.test(entry.name)).map(async (entry) => {
    const path = join(dir, entry.name)
    const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: now }))
    if (mtimeMs < cutoff) await rm(path).catch(() => undefined)
  }))
}
