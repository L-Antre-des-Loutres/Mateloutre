import { createCanvas, loadImage } from "canvas";

/** Longest side kept: enough to check a shiny's colours, well below a phone photo. */
export const MAX_SIDE = 1920;
/** 90 is visually identical to the original for a game screenshot. */
export const JPEG_QUALITY = 0.9;
/** Below this size and MAX_SIDE, the original is kept untouched. */
export const KEEP_ORIGINAL_UNDER_BYTES = 1024 * 1024;

export interface CompressedScreenshot {
    buffer: Buffer;
    contentType: string;
    extension: string;
    compressed: boolean;
}

function extensionOf(contentType: string): string {
    if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
    if (contentType.includes("gif")) return "gif";
    if (contentType.includes("webp")) return "webp";
    return "png";
}

/** Size that fits in MAX_SIDE × MAX_SIDE, keeping the ratio and never enlarging. */
export function fitSize(width: number, height: number): { width: number; height: number } {
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Shrinks a screenshot (max 1920 px, JPEG 90). Keeps the original when it is already
 * small, when it is a GIF (animation would be lost), or when re-encoding would not save space.
 */
export async function compressScreenshot(original: Buffer, contentType: string): Promise<CompressedScreenshot> {
    const keep: CompressedScreenshot = {
        buffer: original, contentType, extension: extensionOf(contentType), compressed: false,
    };
    if (contentType.includes("gif")) return keep;

    const image = await loadImage(original);
    const { width, height } = fitSize(image.width, image.height);
    const resized = width !== image.width || height !== image.height;
    if (!resized && original.length <= KEEP_ORIGINAL_UNDER_BYTES) return keep;

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");
    // JPEG has no transparency: fill with white instead of the default black
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);

    const jpeg = canvas.toBuffer("image/jpeg", { quality: JPEG_QUALITY });
    if (jpeg.length >= original.length) return keep;

    return { buffer: jpeg, contentType: "image/jpeg", extension: "jpg", compressed: true };
}
