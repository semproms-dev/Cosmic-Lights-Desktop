import type { Metadata } from "libraw-wasm";
import type { ImageSource } from "./decodeImage";
import type { NoiseEstimate } from "./noiseEstimate";
import type { LumaHistogram } from "./histogram";

export interface LoadedImage {
    bitmap: ImageBitmap,
    width: number,
    height: number,
    fileName: string,
    /**
     * Which decoder produced these pixels. Ask this, never the file name: the
     * name is what the user's disk claims, this is what actually worked — a JPEG
     * renamed to `.nef` still lands here as `'developed'`.
     */
    source: ImageSource,
    /**
     * Camera metadata, or `null` for an already-developed file (JPEG): those are
     * decoded by the browser, which hands over pixels and nothing else. Every
     * reader must cope with its absence — the Info panel shows blanks and the
     * export skips the EXIF block.
     */
    metadata: Metadata | null,
    /**
     * Noise measured from the pixels at decode time, or `null` when the decoder
     * could not read them for it (or the frame is too small). Lets the Auto
     * denoise button work from the actual noise instead of the ISO alone — and
     * even when the file records no ISO at all.
     */
    noise: NoiseEstimate | null,
    /**
     * Luma histogram measured from the pixels at decode time, or `null` when
     * the decoder could not read them for it. Lets the Auto adjust button work
     * from the actual tonal distribution of the original pixels instead of
     * guessing — and it costs nothing at click time, since the measurement
     * happened when the pixels were already in memory.
     */
    histogram: LumaHistogram | null,
    /**
     * We need to know if the picture has already been denoised to avoid applying the algorithm
     * twice.
     */
    denoised: boolean | undefined
    /**
     * True for the first, low-resolution frame shown while the full photo is
     * still decoding. Transient: the editor replaces it with the real frame as
     * soon as the decode finishes, and the UI uses it to hide the blocking
     * loader and to show a "refining" badge instead.
     */
    preview?: boolean
}

export type ImageState = LoadedImage | null;
export type ImageStatus = 'idle' | 'loading' | 'error';


export interface CropRegion {
    x: number,
    y: number,
    width: number,
    height: number
}

/**
 * It transforms rgb -> rgba (we add an alpha channel)
 * Returns a new array rgba: Uint8ClampedArray
 *
 * @param rgb - The rgb array
 * @param width
 * @param height
 * @returns A new rgb array with alpha channel
 */
export const rgbToRgba = (
    rgb: Uint8Array,
    width: number,
    height: number,
): Uint8ClampedArray<ArrayBuffer> => {
    const pixels = width * height;
    const rgba = new Uint8ClampedArray(pixels * 4)

    for(let i = 0; i < pixels; i++) {
        rgba[i * 4 + 0] = rgb[i*3 + 0];
        rgba[i * 4 + 1] = rgb[i*3 + 1];
        rgba[i * 4 + 2] = rgb[i*3 + 2];
        rgba[i * 4 + 3] = 255;
    }

    return rgba;

}