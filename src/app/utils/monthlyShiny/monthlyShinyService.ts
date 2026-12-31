import { OtterPocketBase } from "../../../otterbots/utils/pocketbase/pocketbase";
import { withSuperuserRetry } from "../../../otterbots/utils/pocketbase/superuserRetry";
import { otterlogs } from "../../../otterbots/utils/otterlogs";
import { DiscordUserRecord } from "../../types/discordUser";
import { PapiService } from "../papi/papiService";
import { findDiscordUserRecordId } from "../screenshotHelper";
import {
    getMonthStart,
    getNextMonthStart,
    getShinyArtworkUrl,
    NO_REPEAT_MONTHS,
    pickMonthlyShiny,
    toPocketBaseDate,
} from "./monthlyShinyLogic";
import { getHuntableForms, ShinyForm } from "./monthlyShinyForms";

export const MONTHLY_SHINY_COLLECTION = "monthly_shiny";
export const MONTHLY_SHINY_STATS_COLLECTION = "monthly_shiny_stats";

/** Collection monthly_shiny */
export interface MonthlyShinyRecord {
    id: string;
    pokemon_symbol: string;
    month: string;
    is_finished: boolean;
    /** False while the staff can still reroll it (preview before the 1st). */
    is_confirmed: boolean;
    /** True once announced to the players, by /shiny-annonce or automatically on the 1st. */
    is_announced: boolean;
    created: string;
    updated: string;
}

/** Collection monthly_shiny_stats. is_validate = false means waiting for a moderator. */
export interface MonthlyShinyStatsRecord {
    id: string;
    discord_user: string;
    monthly_shiny: string;
    completed_at: string;
    is_validate: boolean;
    /** Screenshot sent by the player, compressed by the bot (file field). */
    screen: string;
    /** Optional note of the player (game, encounters, method...). */
    commentaire: string;
    created: string;
    updated: string;
    expand?: { discord_user?: DiscordUserRecord };
}

/** A month's shiny with the display data resolved from PAPI. */
export interface MonthlyShiny {
    record: MonthlyShinyRecord;
    name: string;
    nationalDexNumber: number | undefined;
    artworkUrl: string | undefined;
    /** Forms that count for the hunt: the base one, plus the regional ones (e.g. Zorua de Hisui). */
    forms: ShinyForm[];
}

export interface MonthlyShinyStatus {
    validatedCount: number;
    firstDiscordId: string | undefined;
    mine: "validated" | "pending" | "none";
}

export type SubmitResult =
    | { status: "ok"; statsId: string }
    | { status: "already_validated" | "already_pending" | "no_user" };

const opts = { requestKey: null };

async function collection(name: string) {
    const pb = await OtterPocketBase.getClient();
    return pb.collection(name);
}

/** Escapes a value for a PocketBase filter string. */
function q(value: string): string {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

let startInProgress: Promise<MonthlyShiny | undefined> | null = null;

export class MonthlyShinyService {
    /** French name and shiny artwork of a PAPI symbol, from the PAPI cache. */
    static async resolveSymbol(symbol: string): Promise<Omit<MonthlyShiny, "record">> {
        const list = await PapiService.getAllPokemonForPokedle();
        const pokemon = list.find(p => p.symbol === symbol);
        const name = pokemon?.name ?? symbol;
        const dex = pokemon?.nationalDexNumber;
        return {
            name,
            nationalDexNumber: dex,
            artworkUrl: dex ? getShinyArtworkUrl(dex) : undefined,
            forms: dex ? await getHuntableForms(dex, name) : [],
        };
    }

    /** Resolves the French name and shiny artwork of a record from the PAPI cache. */
    static async resolve(record: MonthlyShinyRecord): Promise<MonthlyShiny> {
        return { record, ...(await this.resolveSymbol(record.pokemon_symbol)) };
    }

    /** Draws a symbol that was not used in the last months nor in `alsoExclude`. */
    private static async pickSymbol(alsoExclude: string[] = []): Promise<string | undefined> {
        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const recent = await withSuperuserRetry(() =>
            col.getList<MonthlyShinyRecord>(1, NO_REPEAT_MONTHS, { sort: "-month", ...opts }),
        );
        const pokemonList = await PapiService.getAllPokemonForPokedle();
        const picked = pickMonthlyShiny(pokemonList, [...recent.items.map(r => r.pokemon_symbol), ...alsoExclude]);
        if (!picked?.symbol) otterlogs.error("Shiny du mois : aucun Pokémon disponible pour le tirage.");
        return picked?.symbol;
    }

    /** The record of the month starting at `monthStart` (UTC midnight), confirmed or not. */
    private static async getMonthRecord(monthStart: Date): Promise<MonthlyShinyRecord | undefined> {
        const next = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));
        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const filter = `month >= ${q(toPocketBaseDate(monthStart))} && month < ${q(toPocketBaseDate(next))}`;
        const result = await withSuperuserRetry(() =>
            col.getList<MonthlyShinyRecord>(1, 1, { filter, sort: "-created", ...opts }),
        );
        return result.items[0];
    }

    /** The confirmed shiny of the month containing `now`: the one players hunt. */
    static async getCurrent(now: Date = new Date()): Promise<MonthlyShiny | undefined> {
        const record = await this.getMonthRecord(getMonthStart(now));
        return record?.is_confirmed ? this.resolve(record) : undefined;
    }

    static async getShinyById(shinyId: string): Promise<MonthlyShiny | undefined> {
        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const record = await withSuperuserRetry(() => col.getOne<MonthlyShinyRecord>(shinyId, opts))
            .catch(() => undefined);
        return record ? this.resolve(record) : undefined;
    }

    /**
     * Next month's shiny, drawn as unconfirmed (is_confirmed = false) if it does not exist yet,
     * so the staff can reroll it before the 1st.
     */
    static async getOrDraftNextMonth(now: Date = new Date()): Promise<MonthlyShiny | undefined> {
        const nextMonth = getNextMonthStart(now);
        const existing = await this.getMonthRecord(nextMonth);
        if (existing) return this.resolve(existing);

        const symbol = await this.pickSymbol();
        if (!symbol) return undefined;

        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const record = await withSuperuserRetry(() =>
            col.create<MonthlyShinyRecord>({
                pokemon_symbol: symbol,
                month: toPocketBaseDate(nextMonth),
                is_finished: false,
                is_confirmed: false,
                is_announced: false,
            }, opts),
        );
        otterlogs.log(`🔮 Shiny du mois prochain présélectionné : ${symbol}`);
        return this.resolve(record);
    }

    /** Draws another Pokémon for an unconfirmed month. Undefined once it is confirmed. */
    static async reroll(shinyId: string): Promise<MonthlyShiny | undefined> {
        const current = await this.getShinyById(shinyId);
        if (!current || current.record.is_confirmed) return undefined;

        const symbol = await this.pickSymbol([current.record.pokemon_symbol]);
        if (!symbol) return undefined;

        const col = await collection(MONTHLY_SHINY_COLLECTION);
        // Re-check: it may have been confirmed while PAPI was answering
        const latest = await withSuperuserRetry(() => col.getOne<MonthlyShinyRecord>(shinyId, opts));
        if (latest.is_confirmed) return undefined;

        const record = await withSuperuserRetry(() =>
            col.update<MonthlyShinyRecord>(shinyId, { pokemon_symbol: symbol }, opts),
        );
        otterlogs.log(`🎲 Shiny du mois reroll : ${current.record.pokemon_symbol} → ${symbol}`);
        return this.resolve(record);
    }

    /** Accepts the Pokémon of a month. Undefined if it was already confirmed or does not exist. */
    static async confirm(shinyId: string): Promise<MonthlyShiny | undefined> {
        const current = await this.getShinyById(shinyId);
        if (!current || current.record.is_confirmed) return undefined;

        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const record = await withSuperuserRetry(() =>
            col.update<MonthlyShinyRecord>(shinyId, { is_confirmed: true }, opts),
        );
        otterlogs.log(`✅ Shiny du mois confirmé : ${record.pokemon_symbol}`);
        return this.resolve(record);
    }

    /** Next month's shiny, confirmed so it can be announced early. The current month keeps running. */
    static async confirmNextMonth(now: Date = new Date()): Promise<MonthlyShiny | undefined> {
        const draft = await this.getOrDraftNextMonth(now);
        if (!draft || draft.record.is_confirmed) return draft;
        // Undefined if a staff member confirmed it in the meantime: read it again
        return (await this.confirm(draft.record.id)) ?? this.getShinyById(draft.record.id);
    }

    /**
     * Starts the month containing `now`: uses its record (drawing one if there is none),
     * confirms it if the staff did not, and closes the previous months.
     */
    static async startCurrentMonth(now: Date = new Date()): Promise<MonthlyShiny | undefined> {
        // One start at a time, so two triggers cannot create two records
        if (startInProgress) return startInProgress;
        startInProgress = this.doStart(now).finally(() => { startInProgress = null; });
        return startInProgress;
    }

    private static async doStart(now: Date): Promise<MonthlyShiny | undefined> {
        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const monthStart = toPocketBaseDate(getMonthStart(now));

        let record = await this.getMonthRecord(getMonthStart(now));
        if (!record) {
            const symbol = await this.pickSymbol();
            if (!symbol) return undefined;
            record = await withSuperuserRetry(() =>
                col.create<MonthlyShinyRecord>({
                    pokemon_symbol: symbol, month: monthStart, is_finished: false, is_confirmed: true, is_announced: false,
                }, opts),
            );
        } else if (!record.is_confirmed) {
            const id = record.id;
            record = await withSuperuserRetry(() => col.update<MonthlyShinyRecord>(id, { is_confirmed: true }, opts));
        }

        await this.closePreviousMonths(now);

        otterlogs.log(`✨ Shiny du mois lancé : ${record.pokemon_symbol}`);
        return this.resolve(record);
    }

    static async setAnnounced(shinyId: string, announced: boolean): Promise<void> {
        const col = await collection(MONTHLY_SHINY_COLLECTION);
        await withSuperuserRetry(() => col.update(shinyId, { is_announced: announced }, opts));
    }

    /** Marks the months before the one containing `now` as finished. */
    static async closePreviousMonths(now: Date = new Date()): Promise<void> {
        const col = await collection(MONTHLY_SHINY_COLLECTION);
        const monthStart = toPocketBaseDate(getMonthStart(now));
        const open = await withSuperuserRetry(() =>
            col.getFullList<MonthlyShinyRecord>({ filter: `is_finished = false && month < ${q(monthStart)}`, ...opts }),
        );
        for (const r of open) {
            await withSuperuserRetry(() => col.update(r.id, { is_finished: true }, opts));
        }
    }

    private static async getUserStats(shinyId: string, pbUserId: string): Promise<MonthlyShinyStatsRecord[]> {
        const col = await collection(MONTHLY_SHINY_STATS_COLLECTION);
        return withSuperuserRetry(() =>
            col.getFullList<MonthlyShinyStatsRecord>({
                filter: `monthly_shiny = ${q(shinyId)} && discord_user = ${q(pbUserId)}`,
                ...opts,
            }),
        );
    }

    /**
     * Creates a pending submission with its screenshot in the `screen` file field,
     * unless the player already has one or is validated.
     */
    static async submit(
        shinyId: string,
        discordId: string,
        screen: { buffer: Buffer; contentType: string; fileName: string },
        commentaire = "",
    ): Promise<SubmitResult> {
        const pbUserId = await findDiscordUserRecordId(discordId);
        if (!pbUserId) return { status: "no_user" };

        const existing = await this.getUserStats(shinyId, pbUserId);
        if (existing.some(s => s.is_validate)) return { status: "already_validated" };
        if (existing.length > 0) return { status: "already_pending" };

        const form = new FormData();
        form.append("discord_user", pbUserId);
        form.append("monthly_shiny", shinyId);
        form.append("completed_at", toPocketBaseDate(new Date()));
        form.append("is_validate", "false");
        if (commentaire) form.append("commentaire", commentaire);
        form.append("screen", new Blob([new Uint8Array(screen.buffer)], { type: screen.contentType }), screen.fileName);

        const col = await collection(MONTHLY_SHINY_STATS_COLLECTION);
        const record = await withSuperuserRetry(() => col.create<MonthlyShinyStatsRecord>(form, opts));
        return { status: "ok", statsId: record.id };
    }

    /** Removes a pending submission (refused, or could not reach the moderators). */
    static async deleteSubmission(statsId: string): Promise<void> {
        const col = await collection(MONTHLY_SHINY_STATS_COLLECTION);
        await withSuperuserRetry(() => col.delete(statsId, opts)).catch(error => {
            otterlogs.warn(`Shiny du mois : suppression de la participation ${statsId} impossible : ${error}`);
        });
    }

    /**
     * Validates a submission. Returns the player's rank for the month (1 = first,
     * by submission date), or undefined if it was already validated or no longer exists.
     */
    static async validate(statsId: string): Promise<{ rank: number; shinyId: string } | undefined> {
        const col = await collection(MONTHLY_SHINY_STATS_COLLECTION);
        const stats = await withSuperuserRetry(() => col.getOne<MonthlyShinyStatsRecord>(statsId, opts))
            .catch(() => undefined);
        if (!stats || stats.is_validate) return undefined;

        await withSuperuserRetry(() => col.update(statsId, { is_validate: true }, opts));

        const before = await withSuperuserRetry(() =>
            col.getList(1, 1, {
                filter: `monthly_shiny = ${q(stats.monthly_shiny)} && is_validate = true && completed_at < ${q(stats.completed_at)}`,
                ...opts,
            }),
        );
        return { rank: before.totalItems + 1, shinyId: stats.monthly_shiny };
    }

    static async getStatus(shinyId: string, discordId: string): Promise<MonthlyShinyStatus> {
        const col = await collection(MONTHLY_SHINY_STATS_COLLECTION);
        const validated = await withSuperuserRetry(() =>
            col.getList<MonthlyShinyStatsRecord>(1, 1, {
                filter: `monthly_shiny = ${q(shinyId)} && is_validate = true`,
                sort: "completed_at",
                expand: "discord_user",
                ...opts,
            }),
        );

        const mineList = await withSuperuserRetry(() =>
            col.getFullList<MonthlyShinyStatsRecord>({
                filter: `monthly_shiny = ${q(shinyId)} && discord_user.discord_id = ${q(discordId)}`,
                ...opts,
            }),
        );
        const mine = mineList.some(s => s.is_validate) ? "validated" : mineList.length > 0 ? "pending" : "none";

        return {
            validatedCount: validated.totalItems,
            firstDiscordId: validated.items[0]?.expand?.discord_user?.discord_id,
            mine,
        };
    }
}
