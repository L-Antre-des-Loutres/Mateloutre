import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ColorResolvable, EmbedBuilder } from "discord.js";
import { formatMonth, ofMonth } from "./monthlyShinyLogic";
import { MonthlyShiny, MonthlyShinyStatus } from "./monthlyShinyService";

export const SHINY_VALIDATE_PREFIX = "shiny_ok";
export const SHINY_REFUSE_PREFIX = "shiny_no";
const SEP = ":";

export const SHINY_COLOR = 0xF1C40F;

/** "Formes acceptées : Zorua, Zorua de Hisui." when the species has regional forms. */
export function formsLine(shiny: MonthlyShiny): string {
    if (shiny.forms.length < 2) return "";
    return `Formes acceptées : ${shiny.forms.map(f => f.name).join(", ")}.`;
}

function withFormsLine(text: string, shiny: MonthlyShiny): string {
    const line = formsLine(shiny);
    return line ? `${text}\n\n${line}` : text;
}

function botColor(): ColorResolvable {
    return (process.env.BOT_COLOR || "#f89800") as ColorResolvable;
}

/** Custom id of a moderation button: prefix, stats record id, player's Discord id. */
export function buildShinyCustomId(action: "validate" | "refuse", statsId: string, discordId: string): string {
    const prefix = action === "validate" ? SHINY_VALIDATE_PREFIX : SHINY_REFUSE_PREFIX;
    return [prefix, statsId, discordId].join(SEP);
}

export function parseShinyCustomId(
    customId: string,
): { action: "validate" | "refuse"; statsId: string; discordId: string } | undefined {
    const parts = customId.split(SEP);
    if (parts.length !== 3) return undefined;
    if (parts[0] === SHINY_VALIDATE_PREFIX) return { action: "validate", statsId: parts[1], discordId: parts[2] };
    if (parts[0] === SHINY_REFUSE_PREFIX) return { action: "refuse", statsId: parts[1], discordId: parts[2] };
    return undefined;
}

/** `early`: announced before its month starts. */
export function buildAnnouncementEmbed(shiny: MonthlyShiny, early = false): EmbedBuilder {
    const when = early ? `En ${formatMonth(shiny.record.month)}` : "Ce mois-ci";
    const deadline = early
        ? "Les captures sont acceptées du 1er à la fin du mois."
        : "Tu as jusqu'à la fin du mois.";
    const embed = new EmbedBuilder()
        .setTitle(`Shiny du mois ${ofMonth(shiny.record.month)} : ${shiny.name}`)
        .setDescription(withFormsLine(
            `${when}, on chasse **${shiny.name}** en shiny, sur le jeu Pokémon que tu veux.\n\n` +
            `Quand tu l'as, envoie ta capture d'écran avec \`/shiny-mois valider\`. ${deadline}`,
            shiny,
        ))
        .setColor(SHINY_COLOR);
    if (shiny.artworkUrl) embed.setImage(shiny.artworkUrl);
    return embed;
}

export function buildStatusEmbed(shiny: MonthlyShiny, status: MonthlyShinyStatus): EmbedBuilder {
    const mine = {
        validated: "Ton shiny est validé.",
        pending: "Capture envoyée, un modérateur doit encore la vérifier.",
        none: "Tu n'as rien envoyé pour l'instant.",
    }[status.mine];

    const embed = new EmbedBuilder()
        .setTitle(`Shiny du mois ${ofMonth(shiny.record.month)} : ${shiny.name}`)
        .setColor(botColor())
        .addFields(
            { name: "Ta chasse", value: mine },
            {
                name: "Joueurs validés",
                value: status.validatedCount === 0 ? "Personne pour l'instant" : `${status.validatedCount}`,
                inline: true,
            },
        );
    const forms = formsLine(shiny);
    if (forms) embed.setDescription(forms);
    if (status.firstDiscordId) {
        embed.addFields({ name: "Premier à l'avoir eu", value: `<@${status.firstDiscordId}>`, inline: true });
    }
    if (shiny.artworkUrl) embed.setThumbnail(shiny.artworkUrl);
    return embed;
}

/* ------------------------- Next month's preview ------------------------- */

export const SHINY_REROLL_PREFIX = "shiny_reroll";
export const SHINY_CONFIRM_PREFIX = "shiny_confirm";

/** Custom id of a preview button: prefix and monthly_shiny record id. */
export function buildPreviewCustomId(action: "reroll" | "confirm", shinyId: string): string {
    return [action === "reroll" ? SHINY_REROLL_PREFIX : SHINY_CONFIRM_PREFIX, shinyId].join(SEP);
}

export function parsePreviewCustomId(customId: string): { action: "reroll" | "confirm"; shinyId: string } | undefined {
    const parts = customId.split(SEP);
    if (parts.length !== 2 || !parts[1]) return undefined;
    if (parts[0] === SHINY_REROLL_PREFIX) return { action: "reroll", shinyId: parts[1] };
    if (parts[0] === SHINY_CONFIRM_PREFIX) return { action: "confirm", shinyId: parts[1] };
    return undefined;
}

export function buildPreviewRow(shinyId: string): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(buildPreviewCustomId("reroll", shinyId))
            .setLabel("Reroll")
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(buildPreviewCustomId("confirm", shinyId))
            .setLabel("Confirmer")
            .setStyle(ButtonStyle.Success),
    );
}

/** Preview of a month still open to rerolls. */
export function buildPreviewEmbed(shiny: MonthlyShiny, rerolls: number, lastRerollBy?: string): EmbedBuilder {
    const embed = new EmbedBuilder()
        .setTitle(`Shiny ${ofMonth(shiny.record.month)} : ${shiny.name} ?`)
        .setDescription(withFormsLine(
            "Vous pouvez en tirer un autre avec Reroll. Sinon, c'est celui-ci qui sera annoncé le 1er à 8h. " +
            "Pour l'annoncer avant : `/shiny-annonce`.",
            shiny,
        ))
        .setColor(SHINY_COLOR)
        .setFooter({ text: rerolls === 0 ? "Tirage initial" : `Reroll n°${rerolls}` });
    if (lastRerollBy) embed.addFields({ name: "Dernier reroll", value: `<@${lastRerollBy}>` });
    if (shiny.artworkUrl) embed.setImage(shiny.artworkUrl);
    return embed;
}

/** Preview once the Pokémon is accepted. */
export function buildConfirmedPreviewEmbed(shiny: MonthlyShiny, confirmedBy?: string): EmbedBuilder {
    const embed = new EmbedBuilder()
        .setTitle(`Shiny ${ofMonth(shiny.record.month)} confirmé : ${shiny.name}`)
        .setDescription(
            `Confirmé${confirmedBy ? ` par <@${confirmedBy}>` : ""}. Annonce le 1er à 8h, ou avant avec \`/shiny-annonce\`.`,
        )
        .setColor(0x57F287);
    if (shiny.artworkUrl) embed.setThumbnail(shiny.artworkUrl);
    return embed;
}
