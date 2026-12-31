// Examples of cron expressions:
//
// ┌──────────────────────────────────────────────────┐
// │  minute  hour  day-of-month  month  day-of-week  │
// └──────────────────────────────────────────────────┘
//
// Examples:
//  - Every day at midnight:
//      time = "0 0 * * *"
//      period = ""
//      expression = "0 0 * * *"
//
//  - Every Monday at 8 AM:
//      time = "0 8 * *"
//      period = "1"
//      expression = "0 8 * * 1"
//
//  - Every weekday at 9 AM (Monday to Friday):
//      time = "0 9 * *"
//      period = "MON-FRI"
//      expression = "0 9 * * MON-FRI"
//
//  - Every minute:
//      time = "* * * * *"
//      period = ""
//      expression = "* * * * *"


import {clientGatewayIntent} from "./client";
import {otterlogs} from "../../otterbots/utils/otterlogs";
import * as fs from "node:fs";
import path from "path";
import {fetchPokeNews} from "../scraper/pokeNewsScraper";
import {createPokeNewsEmbed} from "../scraper/pokeNewsEmbed";
import {TextChannel, ColorResolvable} from "discord.js";
import {inspect} from "node:util";
import {OtterCache} from "../../otterbots/utils/ottercache/ottercache";
import {POKEDLE_CONSTANTS} from "../utils/pokedle/constants";
import {PokedleReminderService} from "../utils/pokedle/pokedleReminderCache";
import {PokedleStatsService} from "../utils/pokedle/mateloutreDleStats";
import {MonthlyShiny, MonthlyShinyService} from "../utils/monthlyShiny/monthlyShinyService";
import {
    buildAnnouncementEmbed,
    buildConfirmedPreviewEmbed,
    buildPreviewEmbed,
    buildPreviewRow,
} from "../utils/monthlyShiny/monthlyShinyEmbeds";
import {deletePreview, getPreview, savePreview} from "../utils/monthlyShiny/monthlyShinyState";
import {withFormsImage} from "../utils/monthlyShiny/monthlyShinyImage";

const CACHE_FILE = path.join(__dirname, '../../../cache/pokekalos-latest-news.cache');

/**
 * Cache partagé du Pokedle — doit correspondre au même fichier que dans pokedeviner.ts.
 * On l'instancie ici pour pouvoir le vider via la tâche planifiée.
 */
const pokedleTaskCache = new OtterCache<unknown>(POKEDLE_CONSTANTS.CACHE_FILE_NAME);

/**
 * Represents a list of scheduled tasks with their respective configurations.
 * Each task contains the following details:
 * - `name`: A string that specifies the name or description of the task.
 * - `time`: A cron-style string that defines when the task is scheduled to run.
 * - `task`: An asynchronous function to be executed at the specified time.
 */
export const tasks = [
    { name: "Pokekalos News Scraper",    time: "*/15 * * * *", task: async () => scrapeNews(),          period: "" },
    { name: "Pokedle Reminders Check",   time: "*/15 * * * *", task: async () => processPokedleReminders(), period: "" },
    { name: "Pokedle Expiration Check",  time: "0 * * * *",    task: async () => PokedleStatsService.expireOldGames(6), period: "" },
    { name: "Pokedle Cache Weekly Clear", time: "0 0 * * 0",   task: async () => clearPokedleCache(),   period: "" },
    // Hourly so a bot that was down at 8 on the 1st still announces the month later that day
    { name: "Monthly Shiny Start",       time: "0 * * * *",    task: async () => announceMonthlyShiny(), period: "" },
    // A month announced early with /shiny-annonce does not go through the start: close the previous ones here
    { name: "Monthly Shiny Close",       time: "5 0 * * *",    task: async () => MonthlyShinyService.closePreviousMonths(), period: "" },
    { name: "Monthly Shiny Preview",     time: "0 * * * *",    task: async () => previewNextMonthlyShiny(), period: "" },
];

/** Hour from which the month is announced on the 1st, and the preview is sent. */
const MONTHLY_SHINY_HOUR = 8;

/** How many days before the 1st the staff gets next month's shiny to reroll or confirm it. */
const MONTHLY_SHINY_PREVIEW_DAYS = 3;

/**
 * On the 1st, announces the month in SHINY_CHANNEL_ID unless the staff already did it with /shiny-annonce,
 * in any channel. After the 1st, only the command announces.
 */
export async function announceMonthlyShiny(now: Date = new Date()): Promise<void> {
    try {
        if (now.getDate() !== 1 || now.getHours() < MONTHLY_SHINY_HOUR) return;

        const channelId = process.env.SHINY_CHANNEL_ID;
        if (!channelId) return;

        const current = await MonthlyShinyService.getCurrent(now);
        if (current?.record.is_announced) return;

        // Check the channel before starting: a started month must get its announcement
        const channel = await clientGatewayIntent.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) {
            otterlogs.error(`Shiny du mois : salon ${channelId} introuvable.`);
            return;
        }

        await publishMonthlyShiny(channel as TextChannel, "current", now);
    } catch (error) {
        otterlogs.error(`Erreur lors de l'annonce du shiny du mois : ${error}`);
    }
}

/**
 * Announces the current or next month's shiny right now, drawing it if needed.
 * Returns undefined when no Pokémon could be drawn.
 */
export async function publishMonthlyShiny(
    channel: TextChannel,
    target: "current" | "next",
    now: Date = new Date(),
): Promise<MonthlyShiny | undefined> {
    const early = target === "next";
    const shiny = early
        ? await MonthlyShinyService.confirmNextMonth(now)
        : await MonthlyShinyService.startCurrentMonth(now);
    if (!shiny) return undefined;

    const media = await withFormsImage(shiny);
    // Marked before sending: if PocketBase is down, better no message than the same one every hour
    await MonthlyShinyService.setAnnounced(shiny.record.id, true);
    try {
        await channel.send({ embeds: [buildAnnouncementEmbed(media.shiny, early)], files: media.files });
    } catch (error) {
        await MonthlyShinyService.setAnnounced(shiny.record.id, shiny.record.is_announced);
        throw error;
    }
    otterlogs.log(`✨ Shiny du mois annoncé : ${shiny.name}`);
    await closeMonthlyShinyPreview(shiny);
    return shiny;
}

/**
 * A few days before the 1st, drafts next month's shiny in PocketBase (is_confirmed = false)
 * and sends it to the moderation channel with Reroll / Confirmer buttons.
 * `force` sends it now, even if it was already sent (testing).
 */
export async function previewNextMonthlyShiny(now: Date = new Date(), force = false): Promise<void> {
    try {
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const daysBeforeFirst = daysInMonth - now.getDate() + 1;
        const inWindow = daysBeforeFirst <= MONTHLY_SHINY_PREVIEW_DAYS && now.getHours() >= MONTHLY_SHINY_HOUR;
        if (!force && !inWindow) return;

        const channelId = process.env.MODERATION_CHANNEL_ID;
        const channel = channelId ? await clientGatewayIntent.channels.fetch(channelId).catch(() => null) : null;
        if (!channel || !channel.isTextBased()) {
            otterlogs.error("Shiny du mois : salon de modération introuvable pour l'aperçu.");
            return;
        }

        const draft = await MonthlyShinyService.getOrDraftNextMonth(now);
        if (!draft) return;
        if (!force && (getPreview(draft.record.id) || draft.record.is_announced)) return;

        const media = await withFormsImage(draft);
        const message = await (channel as TextChannel).send(draft.record.is_confirmed
            ? { embeds: [buildConfirmedPreviewEmbed(media.shiny)], files: media.files }
            : {
                content: "Le shiny du mois prochain est à confirmer.",
                embeds: [buildPreviewEmbed(media.shiny, 0)],
                components: [buildPreviewRow(draft.record.id)],
                files: media.files,
            });
        savePreview(draft.record.id, message.channelId, message.id);
        otterlogs.log(`🔮 Aperçu du shiny du mois prochain envoyé : ${draft.name}`);
    } catch (error) {
        otterlogs.error(`Erreur lors de l'aperçu du shiny du mois prochain : ${error}`);
    }
}

/** Once the month is announced, removes the buttons of a preview nobody confirmed. */
async function closeMonthlyShinyPreview(shiny: MonthlyShiny): Promise<void> {
    const preview = getPreview(shiny.record.id);
    if (!preview) return;
    deletePreview(shiny.record.id);

    try {
        const channel = await clientGatewayIntent.channels.fetch(preview.channelId).catch(() => null);
        if (!channel || !channel.isTextBased()) return;
        const message = await (channel as TextChannel).messages.fetch(preview.messageId);
        // Already confirmed by a staff member: the preview shows it, leave it as is
        if (message.components.length === 0) return;
        const media = await withFormsImage(shiny);
        await message.edit({
            content: "",
            embeds: [buildConfirmedPreviewEmbed(media.shiny).setDescription("Annoncé aux joueurs.")],
            components: [],
            files: media.files,
            attachments: [],
        });
    } catch (error) {
        otterlogs.warn(`Shiny du mois : impossible de mettre à jour l'aperçu : ${error}`);
    }
}

export async function processPokedleReminders() {
    try {
        const dueReminders = PokedleReminderService.getDueReminders();
        if (dueReminders.length === 0) return;

        for (const reminder of dueReminders) {
            try {
                const user = await clientGatewayIntent.users.fetch(reminder.userId);
                if (user) {
                    await user.send("🦦 **Coucou !** Ça fait 24 heures ! Le nouveau Pokémon de la journée est disponible. Reviens jouer avec `/pokedeviner deviner` sur le serveur pour gagner tes points aujourd'hui !");
                    otterlogs.log(`Pokedle Reminder envoyé à ${user.tag}`);
                }
            } catch (e) {
                otterlogs.warn(`Impossible d'envoyer le Pokedle Reminder à l'utilisateur ${reminder.userId} (DM fermés ?) : ${e}`);
            }
            // Remove reminder to avoid spam loops
            PokedleReminderService.removeReminder(reminder.userId);
        }
    } catch (error) {
        otterlogs.error(`Erreur lors du traitement des rappels Pokedle: ${error}`);
    }
}

// Function to be executed at the scheduled time
export async function scrapeNews() {
    otterlogs.log(`Lancement du scraping des actus de Pokekalos.`);

    try {
        // Ensure cache directory exists
        const cacheDir = path.dirname(CACHE_FILE);
        if (!fs.existsSync(cacheDir)) {
            fs.mkdirSync(cacheDir, { recursive: true });
        }

        const lastTitle = fs.existsSync(CACHE_FILE) ? fs.readFileSync(CACHE_FILE, 'utf-8') : '';
        const news = await fetchPokeNews(lastTitle);

        if (!news.length) {
            otterlogs.log('✅ Aucune nouvelle actu.');
            return;
        }

        const newsChannelId = process.env.NEWS_CHANNEL_ID;
        if (!newsChannelId) {
            otterlogs.error("NEWS_CHANNEL_ID not found in .env");
            return;
        }

        const channel = clientGatewayIntent.channels.cache.get(newsChannelId) as TextChannel;
        if (!channel) {
            otterlogs.error(`Channel with ID ${newsChannelId} not found.`);
            return;
        }

        // Envoi des articles du plus ancien au plus récent
        for (const article of news.slice().reverse()) {
            const message = `🗒️ Une nouvelle actualité Pokémon est en ligne sur Pokekalos.`;

            const embed = createPokeNewsEmbed(article, {
                color: (process.env.BOT_COLOR || "#f89800") as ColorResolvable,
                botName: process.env.BOT_NAME || "Mateloutre",
                avatarURL: clientGatewayIntent.user?.displayAvatarURL() || '',
            });

            await channel.send({ content: message, embeds: [embed] });

            otterlogs.log(`✅ Nouvelle actu envoyée : ${article.title}`);
        }

        // On ne met à jour le cache qu'après avoir tout envoyé
        fs.writeFileSync(CACHE_FILE, news[0].title);
    } catch (error) {
        otterlogs.error(`Erreur lors du scraping : ${inspect(error, { depth: 4, colors: false }).slice(0, 1500)}`);
    }
}

/**
 * Nettoie le cache des sessions Pokedle.
 * Planifié pour supprimer uniquement les parties inactives (plus de 6h).
 */
export async function clearPokedleCache(): Promise<void> {
    const sizeBefore = pokedleTaskCache.size();
    let deletedCount = 0;
    const now = new Date();
    const nowTime = now.getTime();
    const todayISO = now.toLocaleDateString('en-CA');

    for (const [key, value] of pokedleTaskCache.entries()) {
        let isInactive = true;

        if (value && typeof value === 'object' && !Array.isArray(value)) {
            if ('startedAt' in value) {
                const startedAt = (value as { startedAt?: string }).startedAt;
                if (startedAt) {
                    const startedDate = new Date(startedAt).getTime();
                    const diffHours = (nowTime - startedDate) / (1000 * 60 * 60);
                    if (diffHours < 6) {
                        isInactive = false;
                    }
                }
            }
        }

        if (key.includes(todayISO)) {
            isInactive = false;
        }

        if (isInactive) {
            pokedleTaskCache.delete(key);
            deletedCount++;
        }
    }

    otterlogs.log(`🧹 Cache Pokedle nettoyé : ${deletedCount} donnée(s) inactive(s) supprimée(s) sur ${sizeBefore}.`);
}
