import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ColorResolvable, EmbedBuilder } from "discord.js";
import { formatMonth } from "./monthlyShinyLogic";
import { MonthlyShiny, MonthlyShinyStatus } from "./monthlyShinyService";

export const SHINY_VALIDATE_PREFIX = "shiny_ok";
export const SHINY_REFUSE_PREFIX = "shiny_no";
const SEP = ":";

export const SHINY_COLOR = 0xF1C40F;

/** "Toutes ses formes comptent : Zorua, Zorua de Hisui" when the species has regional forms. */
export function formsLine(shiny: MonthlyShiny): string {
    if (shiny.forms.length < 2) return "";
    return `Toutes ses formes comptent : ${shiny.forms.map(f => `**${f.name}**`).join(", ")}.`;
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

export function buildAnnouncementEmbed(shiny: MonthlyShiny): EmbedBuilder {
    const embed = new EmbedBuilder()
        .setTitle(`✨ Shiny du mois de ${formatMonth(shiny.record.month)} : ${shiny.name} !`)
        .setDescription(withFormsLine(
            `Ce mois-ci, la chasse est ouverte sur **${shiny.name}** chromatique !\n\n` +
            `Capture-le dans le jeu Pokémon de ton choix, puis envoie une capture d'écran avec ` +
            "`/shiny-mois valider` pour faire valider ta chasse par l'équipe. Bonne chance ! 🍀",
            shiny,
        ))
        .setColor(SHINY_COLOR)
        .setFooter({ text: "Fin de la chasse le dernier jour du mois" });
    if (shiny.artworkUrl) embed.setImage(shiny.artworkUrl);
    return embed;
}

export function buildStatusEmbed(shiny: MonthlyShiny, status: MonthlyShinyStatus): EmbedBuilder {
    const mine = {
        validated: "✅ Tu as déjà validé ce shiny, bravo !",
        pending: "⏳ Ta capture attend la validation d'un modérateur.",
        none: "🔍 Pas encore trouvé. Bonne chasse !",
    }[status.mine];

    const embed = new EmbedBuilder()
        .setTitle(`✨ Shiny du mois de ${formatMonth(shiny.record.month)} : ${shiny.name}`)
        .setColor(botColor())
        .addFields(
            { name: "Ta chasse", value: mine },
            {
                name: "Chasseurs validés",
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
            .setEmoji("🎲")
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(buildPreviewCustomId("confirm", shinyId))
            .setLabel("Confirmer")
            .setEmoji("✅")
            .setStyle(ButtonStyle.Success),
    );
}

/** Preview of a month still open to rerolls. */
export function buildPreviewEmbed(shiny: MonthlyShiny, rerolls: number, lastRerollBy?: string): EmbedBuilder {
    const monthLabel = formatMonth(shiny.record.month);
    const embed = new EmbedBuilder()
        .setTitle(`🔮 Aperçu du shiny de ${monthLabel} : ${shiny.name}`)
        .setDescription(withFormsLine(
            `Voici le Pokémon prévu pour la chasse de ${monthLabel}. Il sera annoncé le 1er du mois à 8h.\n` +
            "Il ne vous plaît pas ? **Reroll** pour en tirer un autre, ou **Confirmer** pour le garder.\n" +
            "Sans confirmation, il sera confirmé automatiquement le 1er.",
            shiny,
        ))
        .setColor(SHINY_COLOR)
        .setFooter({ text: rerolls === 0 ? "Tirage initial" : `Reroll n°${rerolls}` });
    if (lastRerollBy) embed.addFields({ name: "Dernier reroll", value: `<@${lastRerollBy}>` });
    if (shiny.artworkUrl) embed.setImage(shiny.artworkUrl);
    return embed;
}

/** Preview once the Pokémon is accepted: by a staff member, or automatically on the 1st. */
export function buildConfirmedPreviewEmbed(shiny: MonthlyShiny, confirmedBy?: string): EmbedBuilder {
    const embed = new EmbedBuilder()
        .setTitle(`✅ Shiny de ${formatMonth(shiny.record.month)} confirmé : ${shiny.name}`)
        .setDescription(
            confirmedBy
                ? `Confirmé par <@${confirmedBy}>. Il sera annoncé aux joueurs le 1er du mois à 8h.`
                : "Confirmé automatiquement au lancement du mois.",
        )
        .setColor(0x57F287);
    if (shiny.artworkUrl) embed.setThumbnail(shiny.artworkUrl);
    return embed;
}
