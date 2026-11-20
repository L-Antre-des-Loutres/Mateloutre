import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    SlashCommandBuilder,
    TextChannel,
} from "discord.js";
import axios from "axios";
import { otterlogs } from "../../otterbots/utils/otterlogs";
import { compressScreenshot } from "../utils/monthlyShiny/screenshotCompression";
import { MonthlyShinyService } from "../utils/monthlyShiny/monthlyShinyService";
import { buildShinyCustomId, buildStatusEmbed, SHINY_COLOR } from "../utils/monthlyShiny/monthlyShinyEmbeds";
import { formatMonth } from "../utils/monthlyShiny/monthlyShinyLogic";
import { withFormsImage } from "../utils/monthlyShiny/monthlyShinyImage";

const STRINGS = {
    noShiny: "🦦 Le shiny du mois n'a pas encore été tiré. Rendez-vous le 1er du mois à 8h !",
    guildOnly: "Cette commande s'utilise sur le serveur, pas en message privé.",
    notImage: "Le fichier fourni n'est pas une image.",
    noModChannel: "Le salon de modération est introuvable. Contacte un administrateur.",
    noUser: "🦦 Impossible de retrouver ton profil. Réessaie plus tard !",
    alreadyValidated: "✅ Ta chasse du mois est déjà validée, bravo !",
    alreadyPending: "⏳ Tu as déjà une capture en attente de validation. Patience !",
    success: (name: string) =>
        `✨ Ta capture de **${name}** chromatique a été envoyée ! Un modérateur va la vérifier. ⏳`,
} as const;

function extensionOf(contentType: string | null): string {
    if (!contentType) return "png";
    if (contentType.includes("jpeg") || contentType.includes("jpg")) return "jpg";
    if (contentType.includes("gif")) return "gif";
    if (contentType.includes("webp")) return "webp";
    return "png";
}

export default {
    data: new SlashCommandBuilder()
        .setName("shiny-mois")
        .setDescription("La chasse au shiny du mois.")
        .addSubcommand(sub =>
            sub.setName("voir")
                .setDescription("Voir le shiny à chasser ce mois-ci et où tu en es."),
        )
        .addSubcommand(sub =>
            sub.setName("valider")
                .setDescription("Envoyer la capture de ton shiny pour la faire valider.")
                .addAttachmentOption(option =>
                    option.setName("image")
                        .setDescription("Une capture d'écran de ton shiny dans le jeu")
                        .setRequired(true),
                )
                .addStringOption(option =>
                    option.setName("commentaire")
                        .setDescription("Le jeu, le nombre de rencontres, la méthode... (optionnel)")
                        .setRequired(false)
                        .setMaxLength(500),
                ),
        ),

    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const shiny = await MonthlyShinyService.getCurrent();
        if (!shiny) {
            await interaction.editReply(STRINGS.noShiny);
            return;
        }

        if (interaction.options.getSubcommand() === "voir") {
            const status = await MonthlyShinyService.getStatus(shiny.record.id, interaction.user.id);
            const media = await withFormsImage(shiny);
            await interaction.editReply({ embeds: [buildStatusEmbed(media.shiny, status)], files: media.files });
            return;
        }

        // --- valider ---
        if (!interaction.inGuild()) {
            await interaction.editReply(STRINGS.guildOnly);
            return;
        }

        const image = interaction.options.getAttachment("image", true);
        const comment = interaction.options.getString("commentaire") ?? "";

        if (!image.contentType?.startsWith("image/")) {
            await interaction.editReply(STRINGS.notImage);
            return;
        }

        const modChannelId = process.env.MODERATION_CHANNEL_ID;
        const modChannel = modChannelId
            ? await interaction.client.channels.fetch(modChannelId).catch(() => null)
            : null;
        if (!modChannel || !modChannel.isTextBased()) {
            await interaction.editReply(STRINGS.noModChannel);
            return;
        }

        // Download and shrink the screenshot once: the same file goes to PocketBase and Discord
        const original = Buffer.from((await axios.get<ArrayBuffer>(image.url, { responseType: "arraybuffer" })).data);
        const screen = await compressScreenshot(original, image.contentType).catch(() => ({
            buffer: original, contentType: image.contentType ?? "image/png",
            extension: extensionOf(image.contentType), compressed: false,
        }));
        if (screen.compressed) {
            otterlogs.debug(`Shiny du mois : capture compressée ${original.length} → ${screen.buffer.length} octets`);
        }
        const fileName = `shiny_${shiny.record.id}_${interaction.user.id}.${screen.extension}`;

        const submit = await MonthlyShinyService.submit(shiny.record.id, interaction.user.id, {
            buffer: screen.buffer, contentType: screen.contentType, fileName,
        }, comment);
        if (submit.status !== "ok") {
            const reply = {
                already_validated: STRINGS.alreadyValidated,
                already_pending: STRINGS.alreadyPending,
                no_user: STRINGS.noUser,
            }[submit.status];
            await interaction.editReply(reply);
            return;
        }

        try {
            const file = new AttachmentBuilder(screen.buffer, { name: fileName });
            const media = await withFormsImage(shiny);

            const embed = new EmbedBuilder()
                .setAuthor({ name: interaction.user.tag, iconURL: interaction.user.displayAvatarURL() })
                .setTitle(`✨ Shiny du mois de ${formatMonth(shiny.record.month)} à valider : ${shiny.name}`)
                .addFields({ name: "Joueur", value: `<@${interaction.user.id}>`, inline: true })
                .setImage(`attachment://${fileName}`)
                .setColor(SHINY_COLOR)
                .setTimestamp();
            if (media.shiny.artworkUrl) embed.setThumbnail(media.shiny.artworkUrl);
            if (comment) embed.addFields({ name: "Commentaire", value: comment });

            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(buildShinyCustomId("validate", submit.statsId, interaction.user.id))
                    .setLabel("Valider")
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(buildShinyCustomId("refuse", submit.statsId, interaction.user.id))
                    .setLabel("Refuser")
                    .setStyle(ButtonStyle.Danger),
            );

            await (modChannel as TextChannel).send({
                embeds: [embed],
                components: [row],
                files: [file, ...media.files],
            });
        } catch (error) {
            await MonthlyShinyService.deleteSubmission(submit.statsId);
            throw error;
        }

        otterlogs.log(`Shiny du mois : capture envoyée par ${interaction.user.tag}`);
        await interaction.editReply(STRINGS.success(shiny.name));
    },
};
