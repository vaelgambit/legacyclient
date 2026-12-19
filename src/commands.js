import {
  SlashCommandBuilder,
  PermissionFlagsBits,
  InteractionContextType,
  ChannelType,
} from 'discord.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('download')
    .setDescription('Schickt dir die hinterlegte Datei (auch per DM).')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('admindownload')
    .setDescription('Legt die Download-Datei und die benötigte Rolle fest.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addAttachmentOption((o) =>
      o.setName('datei').setDescription('Datei, die bei /download verschickt wird').setRequired(false),
    )
    .addRoleOption((o) =>
      o.setName('rolle').setDescription('Nur diese Rolle darf /download nutzen').setRequired(false),
    )
    .addChannelOption((o) =>
      o
        .setName('kanal')
        .setDescription('Download-Channel: Alle normalen Nachrichten dort werden sofort gelöscht')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false),
    )
    .addBooleanOption((o) =>
      o.setName('kanal_entfernen').setDescription('Download-Channel wieder abschalten (nichts wird mehr gelöscht)').setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName('setuptag')
    .setDescription('Öffnet das Dashboard für Rollen beim Tragen des Server-Tags.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild),
].map((c) => c.toJSON());
