import {
    AttachmentBuilder,
    ButtonInteraction,
    EmbedBuilder,
    MessageFlags,
    TextChannel,
} from "discord.js";
import { otterlogs } from "../../../otterbots/utils/otterlogs";
import { REFUSED_COLOR, REFUSED_EMOJI, VALIDATED_COLOR, VALIDATED_EMOJI } from "../screenshotHelper";
import { formatMonth } from "./monthlyShinyLogic";
import { MonthlyShiny, MonthlyShinyService } from "./monthlyShinyService";
import {
    buildConfirmedPreviewEmbed,
    buildPreviewEmbed,
    buildPreviewRow,
    parsePreviewCustomId,
    parseShinyCustomId,
    SHINY_COLOR,
} from "./monthlyShinyEmbeds";
import { countReroll } from "./monthlyShinyState";
import { withFormsImage } from "./monthlyShinyImage";

/**
 * Handles the Valider / Refuser buttons of a monthly shiny submission.
 * @returns false when the button is not a monthly shiny one.
 */
export async function handleMonthlyShinyButton(interaction: ButtonInteraction): Promise<boolean> {
    const parsed = parseShinyCustomId(interaction.customId);
    if (!parsed) return false;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const modEmbed = interaction.message.embeds[0];

    try {
        if (parsed.action === "refuse") {
            await MonthlyShinyService.deleteSubmission(parsed.statsId);
            await interaction.message.edit({
                embeds: [EmbedBuilder.from(modEmbed).setColor(REFUSED_COLOR)
                    .addFields({ name: "Statut", value: `${REFUSED_EMOJI} Refusée par <@${interaction.user.id}>` })],
                components: [],
            });

            const player = await interaction.client.users.fetch(parsed.discordId).catch(() => null);
            await player?.send(
                `${REFUSED_EMOJI} Ta capture pour le shiny du mois n'a pas été validée. ` +
                "Tu peux en renvoyer une avec `/shiny-mois valider` !",
            ).catch(() => otterlogs.warn(`Shiny du mois : DM impossible pour ${parsed.discordId}`));

            await interaction.editReply("Capture refusée, le joueur a été prévenu.");
            otterlogs.log(`Shiny du mois : capture de ${parsed.discordId} refusée par ${interaction.user.tag}`);
            return true;
        }

        const result = await MonthlyShinyService.validate(parsed.statsId);
        await interaction.message.edit({
            embeds: [EmbedBuilder.from(modEmbed).setColor(VALIDATED_COLOR)
                .addFields({ name: "Statut", value: `${VALIDATED_EMOJI} Validée par <@${interaction.user.id}>` })],
            components: [],
        });

        if (!result) {
            await interaction.editReply("Cette participation était déjà validée ou n'existe plus.");
            return true;
        }

        const shiny = await MonthlyShinyService.getShinyById(result.shinyId);
        if (shiny) await announceValidation(interaction, shiny, parsed.discordId, result.rank);

        await interaction.editReply("Shiny validé et annoncé !");
        otterlogs.log(`Shiny du mois : capture de ${parsed.discordId} validée par ${interaction.user.tag} (rang ${result.rank})`);
    } catch (error) {
        otterlogs.error(`Shiny du mois : erreur sur le bouton de modération : ${error}`);
        await interaction.editReply("Une erreur est survenue lors du traitement de l'action.");
    }
    return true;
}

async function announceValidation(
    interaction: ButtonInteraction,
    shiny: MonthlyShiny,
    discordId: string,
    rank: number,
): Promise<void> {
    const channelId = process.env.SHINY_CHANNEL_ID;
    if (!channelId) {
        otterlogs.warn("Shiny du mois : SHINY_CHANNEL_ID absent, validation non annoncée.");
        return;
    }
    const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
        otterlogs.warn(`Shiny du mois : salon ${channelId} introuvable.`);
        return;
    }

    const media = await withFormsImage(shiny);
    shiny = media.shiny;

    const rankText = rank === 1 ? "🥇 Premier chasseur du mois !" : `${rank}ᵉ chasseur du mois.`;
    const embed = new EmbedBuilder()
        .setTitle(`🎉 ${shiny.name} chromatique capturé !`)
        .setDescription(`<@${discordId}> a capturé le shiny du mois de ${formatMonth(shiny.record.month)} !\n${rankText}`)
        .setColor(SHINY_COLOR);
    if (shiny.artworkUrl) embed.setThumbnail(shiny.artworkUrl);

    const files: AttachmentBuilder[] = [...media.files];
    const screenshot = interaction.message.attachments.first();
    if (screenshot) {
        files.push(new AttachmentBuilder(screenshot.url, { name: screenshot.name }));
        embed.setImage(`attachment://${screenshot.name}`);
    }

    await (channel as TextChannel).send({ embeds: [embed], files });
}

/**
 * Handles the Reroll / Confirmer buttons of next month's preview.
 * @returns false when the button is not a preview one.
 */
export async function handleMonthlyShinyPreviewButton(interaction: ButtonInteraction): Promise<boolean> {
    const parsed = parsePreviewCustomId(interaction.customId);
    if (!parsed) return false;

    await interaction.deferUpdate();
    try {
        if (parsed.action === "confirm") {
            const shiny = await MonthlyShinyService.confirm(parsed.shinyId);
            if (!shiny) {
                await interaction.editReply({ components: [] });
                await interaction.followUp({ content: "Ce shiny est déjà confirmé.", flags: MessageFlags.Ephemeral });
                return true;
            }
            const media = await withFormsImage(shiny);
            await interaction.editReply({
                content: "",
                embeds: [buildConfirmedPreviewEmbed(media.shiny, interaction.user.id)],
                components: [],
                files: media.files,
                attachments: [],
            });
            otterlogs.log(`Shiny du mois : ${shiny.name} confirmé par ${interaction.user.tag}`);
            return true;
        }

        const shiny = await MonthlyShinyService.reroll(parsed.shinyId);
        if (!shiny) {
            await interaction.editReply({ components: [] });
            await interaction.followUp({
                content: "Ce shiny est déjà confirmé, il ne peut plus être reroll.",
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }

        const rerolls = countReroll(parsed.shinyId);
        const media = await withFormsImage(shiny);
        await interaction.editReply({
            embeds: [buildPreviewEmbed(media.shiny, rerolls, interaction.user.id)],
            components: [buildPreviewRow(parsed.shinyId)],
            // Replace the previous Pokémon's image
            files: media.files,
            attachments: [],
        });
        otterlogs.log(`Shiny du mois : reroll par ${interaction.user.tag} → ${shiny.name}`);
    } catch (error) {
        otterlogs.error(`Shiny du mois : erreur sur le bouton d'aperçu : ${error}`);
        await interaction.followUp({ content: "L'action a échoué, réessaie.", flags: MessageFlags.Ephemeral })
            .catch(() => undefined);
    }
    return true;
}
