import fs from "fs";
import path from "path";
import { otterlogs } from "../../../otterbots/utils/otterlogs";

/**
 * What PocketBase does not hold: which month was already announced to the players,
 * and where each month's preview message is, to edit it on reroll and confirmation.
 */
interface MonthlyShinyState {
    /** monthly_shiny record id of the last month announced. */
    announcedShinyId?: string;
    /** Preview message per monthly_shiny record id. */
    previews: Record<string, { channelId: string; messageId: string; rerolls: number }>;
}

const STATE_FILE = path.resolve(process.cwd(), "cache", "monthly_shiny_state.json");

function read(): MonthlyShinyState {
    try {
        if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as MonthlyShinyState;
    } catch (error) {
        otterlogs.error(`Shiny du mois : lecture de l'état local impossible : ${error}`);
    }
    return { previews: {} };
}

function write(state: MonthlyShinyState): void {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function isAnnounced(shinyId: string): boolean {
    return read().announcedShinyId === shinyId;
}

export function markAnnounced(shinyId: string): void {
    write({ ...read(), announcedShinyId: shinyId });
}

export function getPreview(shinyId: string): { channelId: string; messageId: string; rerolls: number } | undefined {
    return read().previews[shinyId];
}

export function savePreview(shinyId: string, channelId: string, messageId: string, rerolls = 0): void {
    const state = read();
    state.previews[shinyId] = { channelId, messageId, rerolls };
    write(state);
}

/** Counts a reroll and returns the new total. */
export function countReroll(shinyId: string): number {
    const state = read();
    const preview = state.previews[shinyId];
    if (!preview) return 0;
    preview.rerolls += 1;
    write(state);
    return preview.rerolls;
}

export function deletePreview(shinyId: string): void {
    const state = read();
    delete state.previews[shinyId];
    write(state);
}
