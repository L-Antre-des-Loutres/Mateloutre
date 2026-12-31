import { AttachmentBuilder } from "discord.js";
import { createCanvas } from "canvas";
import { loadSprite } from "../papi/spriteLoader";
import type { MonthlyShiny } from "./monthlyShinyService";

const CELL = 400;
const GAP = 20;

/**
 * Draws every form side by side on one transparent image.
 * Returns undefined when no artwork could be loaded.
 */
async function renderForms(urls: string[]): Promise<Buffer | undefined> {
    const sprites = (await Promise.all(urls.map(loadSprite))).filter(s => s !== null);
    if (sprites.length === 0) return undefined;

    const canvas = createCanvas(sprites.length * CELL + (sprites.length - 1) * GAP, CELL);
    const ctx = canvas.getContext("2d");
    sprites.forEach((sprite, i) => {
        const scale = Math.min(CELL / sprite.width, CELL / sprite.height);
        const w = sprite.width * scale;
        const h = sprite.height * scale;
        ctx.drawImage(sprite, i * (CELL + GAP) + (CELL - w) / 2, (CELL - h) / 2, w, h);
    });
    return canvas.toBuffer("image/png");
}

/**
 * For a shiny with several huntable forms, builds one image with all of them and returns
 * a copy whose artworkUrl points to it, plus the file to attach to the message.
 * With a single form, returns the shiny untouched and no file.
 */
export async function withFormsImage(
    shiny: MonthlyShiny,
): Promise<{ shiny: MonthlyShiny; files: AttachmentBuilder[] }> {
    if (shiny.forms.length < 2) return { shiny, files: [] };

    const buffer = await renderForms(shiny.forms.map(f => f.artworkUrl)).catch(() => undefined);
    if (!buffer) return { shiny, files: [] };

    const name = `shiny_${shiny.record.pokemon_symbol}.png`;
    return {
        shiny: { ...shiny, artworkUrl: `attachment://${name}` },
        files: [new AttachmentBuilder(buffer, { name })],
    };
}
