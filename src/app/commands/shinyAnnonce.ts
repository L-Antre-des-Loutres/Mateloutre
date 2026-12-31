import {
    ChannelType,
    ChatInputCommandInteraction,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
    TextChannel,
} from "discord.js";
import { publishMonthlyShiny } from "../config/task";
import { otterlogs } from "../../otterbots/utils/otterlogs";

const NEEDED_PERMISSIONS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.AttachFiles,
];

export default {
    // Separate from /shiny-mois: Discord sets permissions per command, not per subcommand
    data: new SlashCommandBuilder()
        .setName("shiny-annonce")
        .setDescription("Annoncer le shiny du mois (staff).")
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addStringOption(option =>
            option.setName("mois")
                .setDescription("Le mois à annoncer")
                .setRequired(true)
                .addChoices(
                    { name: "Ce mois-ci", value: "current" },
                    { name: "Le mois prochain", value: "next" },
                ),
        )
        .addChannelOption(option =>
            option.setName("salon")
                .setDescription("Le salon où envoyer l'annonce")
                .setRequired(true)
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),

    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        // Discord does not check command permissions in DMs
        if (!interaction.inGuild()) {
            await interaction.editReply("Cette commande s'utilise sur le serveur, pas en message privé.");
            return;
        }

        // Check the channel first: publishing confirms the Pokémon before sending the message
        const channelId = interaction.options.getChannel("salon", true).id;
        const channel = await interaction.client.channels.fetch(channelId).catch(() => null) as TextChannel | null;
        if (!channel?.permissionsFor(interaction.client.user)?.has(NEEDED_PERMISSIONS)) {
            await interaction.editReply(`Je ne peux pas envoyer de message avec image dans <#${channelId}>.`);
            return;
        }

        const target = interaction.options.getString("mois", true) === "next" ? "next" : "current";
        const shiny = await publishMonthlyShiny(channel, target);
        if (!shiny) {
            await interaction.editReply("Aucun Pokémon n'a pu être tiré, rien n'a été annoncé.");
            return;
        }

        otterlogs.log(`Shiny du mois : annonce lancée par ${interaction.user.tag}`);
        await interaction.editReply(`${shiny.name} annoncé dans <#${channelId}>.`);
    },
};
