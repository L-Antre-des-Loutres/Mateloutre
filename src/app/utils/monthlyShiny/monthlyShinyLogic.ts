import { PokemonData } from "../pokedle/gameLogic";

/** Tags of Pokémon left out of the draw: most of them are shiny-locked or event-only. */
export const EXCLUDED_TAGS = ["legendary", "mythical"];

/** How many previous months' Pokémon cannot be drawn again. */
export const NO_REPEAT_MONTHS = 12;

/**
 * First day of the date's month (local calendar), as UTC midnight.
 * That is the value stored in `monthly_shiny.month`.
 */
export function getMonthStart(date: Date = new Date()): Date {
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), 1));
}

/** First day of the following month, same convention as getMonthStart. */
export function getNextMonthStart(date: Date = new Date()): Date {
    return new Date(Date.UTC(date.getFullYear(), date.getMonth() + 1, 1));
}

/** PocketBase date format: "2026-11-01 00:00:00.000Z". */
export function toPocketBaseDate(date: Date): string {
    return date.toISOString().replace("T", " ");
}

/** "2026-11-01 00:00:00.000Z" → "novembre 2026" */
export function formatMonth(month: string | Date): string {
    const date = typeof month === "string" ? new Date(month.replace(" ", "T")) : month;
    return date.toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Month with its preposition: "de novembre 2026", "d'avril 2027". */
export function ofMonth(month: string): string {
    const label = formatMonth(month);
    return /^[ao]/.test(label) ? `d'${label}` : `de ${label}`;
}

/**
 * Keeps one entry per national dex number (alternate forms share it),
 * drops Pokémon without a dex number or symbol, and the excluded tags.
 */
export function getEligiblePokemon(list: PokemonData[]): PokemonData[] {
    const byDex = new Map<number, PokemonData>();
    for (const p of list) {
        if (!p.nationalDexNumber || !p.symbol) continue;
        if (p.tags?.some(t => EXCLUDED_TAGS.includes(t))) continue;
        const existing = byDex.get(p.nationalDexNumber);
        // Prefer the lowest id, which is the base form
        if (!existing || p.id < existing.id) byDex.set(p.nationalDexNumber, p);
    }
    return [...byDex.values()];
}

/**
 * Draws a Pokémon among the eligible ones, avoiding the recently drawn symbols
 * unless that leaves nothing to draw.
 */
export function pickMonthlyShiny(
    list: PokemonData[],
    recentSymbols: string[],
    random: () => number = Math.random,
): PokemonData | undefined {
    const eligible = getEligiblePokemon(list);
    const fresh = eligible.filter(p => !recentSymbols.includes(p.symbol!));
    const pool = fresh.length > 0 ? fresh : eligible;
    if (pool.length === 0) return undefined;
    return pool[Math.floor(random() * pool.length)];
}

/** Shiny official artwork, indexed by national dex number. */
export function getShinyArtworkUrl(nationalDexNumber: number): string {
    return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/shiny/${nationalDexNumber}.png`;
}
