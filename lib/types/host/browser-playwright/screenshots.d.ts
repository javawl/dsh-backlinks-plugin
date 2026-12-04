/**
 * Screenshots are evidence for humans, never model input: they are written to the harness
 * cache instead of travelling inside tool results, and pruned by age so they do not pile up.
 */
export declare const SCREENSHOT_MAX_AGE_MS: number;
export interface SavedScreenshot {
    readonly path: string;
    readonly width: number;
    readonly height: number;
}
/** Pixel size read from the PNG header: signature, then the IHDR length and type, then width and height. */
export declare function pngDimensions(png: Buffer): {
    width: number;
    height: number;
};
export declare function saveScreenshot(dir: string, png: Buffer, now?: number): Promise<SavedScreenshot>;
/** Delete screenshot files older than `maxAgeMs`. Best effort: an unreadable directory or file is skipped. */
export declare function pruneScreenshots(dir: string, now?: number, maxAgeMs?: number): Promise<void>;
