import { AttachmentBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { getGuild, save, storeAttachment, loadDownloadFile } from './storage.js';

const EPHEMERAL = { flags: MessageFlags.Ephemeral };

function memberHasRole(member, roleId) {
  const roles = member.roles;
  return Array.isArray(roles) ? roles.includes(roleId) : roles.cache.has(roleId);
}

export async function handleDownload(interaction) {
  const cfg = getGuild(interaction.guildId).download;

  if (!cfg.roleId) {
    return interaction.reply({ content: 'No role has been set for /download yet.', ...EPHEMERAL });
  }
  if (!memberHasRole(interaction.member, cfg.roleId)) {
    return interaction.reply({ content: `You need the <@&${cfg.roleId}> role to use /download.`, ...EPHEMERAL });
  }
  if (!cfg.fileName) {
    return interaction.reply({ content: 'No file has been uploaded yet.', ...EPHEMERAL });
  }

  await interaction.deferReply(EPHEMERAL);

  const data = await loadDownloadFile(cfg);
  if (!data) {
    return interaction.editReply({ content: 'The file could not be found. An admin needs to upload it again with /admindownload.' });
  }

  let dmSent = true;
  try {
    await interaction.user.send({
      content: `Your download from **${interaction.guild.name}**:`,
      files: [new AttachmentBuilder(data, { name: cfg.fileName })],
    });
  } catch {
    dmSent = false;
  }

  await interaction.editReply({
    content: dmSent
      ? 'Here is your file. A copy has also been sent to your DMs.'
      : 'Here is your file. I could not send it via DM, your DMs are probably closed.',
    files: [new AttachmentBuilder(data, { name: cfg.fileName })],
  });
}

/** Löscht im Download-Channel jede Nachricht, die nicht vom Bot selbst kommt. */
export async function handleCleanChannel(message) {
  if (!message.guildId) return;
  const cfg = getGuild(message.guildId).download;
  if (!cfg.cleanChannelId || message.channelId !== cfg.cleanChannelId) return;
  if (message.author?.id === message.client.user.id) return;
  if (!message.deletable) return;
  await message.delete().catch((err) => {
    if (err.code !== 10008) console.error('Nachricht konnte nicht gelöscht werden:', err.message); // 10008 = schon gelöscht
  });
}

export async function handleAdminDownload(interaction) {
  const attachment = interaction.options.getAttachment('datei');
  const role = interaction.options.getRole('rolle');
  const channel = interaction.options.getChannel('kanal');
  const removeChannel = interaction.options.getBoolean('kanal_entfernen') === true;
  const guildCfg = getGuild(interaction.guildId);
  const cfg = guildCfg.download;

  await interaction.deferReply(EPHEMERAL);

  if (attachment) {
    const stored = await storeAttachment(interaction.guildId, attachment);
    cfg.fileName = stored.fileName;
    cfg.filePath = stored.filePath;
    cfg.fileMessageId = stored.fileMessageId;
  }
  if (role) cfg.roleId = role.id;
  if (channel) cfg.cleanChannelId = channel.id;
  if (removeChannel) cfg.cleanChannelId = null;
  save();

  const changed = attachment || role || channel || removeChannel;
  const lines = [
    changed ? '✅ Einstellungen gespeichert.' : 'ℹ️ Aktuelle Einstellungen (zum Ändern `datei`, `rolle` oder `kanal` angeben):',
    `**Datei:** ${cfg.fileName ?? 'keine'}`,
    `**Rolle:** ${cfg.roleId ? `<@&${cfg.roleId}>` : 'keine'}`,
    `**Download-Channel (wird sauber gehalten):** ${cfg.cleanChannelId ? `<#${cfg.cleanChannelId}>` : 'keiner'}`,
  ];

  if (cfg.cleanChannelId) {
    const ch = interaction.guild.channels.cache.get(cfg.cleanChannelId);
    const perms = ch?.permissionsFor(interaction.guild.members.me);
    if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageMessages])) {
      lines.push('⚠️ Mir fehlen in diesem Channel die Rechte „Kanal ansehen“ und/oder „Nachrichten verwalten“ – sonst kann ich nichts löschen.');
    }
  }
  if (attachment && attachment.size > 10 * 1024 * 1024) {
    lines.push('⚠️ Die Datei ist größer als 10 MB. Auf Servern ohne Boost kann der Bot sie eventuell nicht verschicken.');
  }
  await interaction.editReply({ content: lines.join('\n') });
}
