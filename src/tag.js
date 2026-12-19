import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { getGuild, save } from './storage.js';

const EPHEMERAL = { flags: MessageFlags.Ephemeral };

// ---------- Logik ----------

/**
 * Trägt der User den eingestellten Server-Tag?
 * Geprüft wird bewusst NUR das globale Hauptprofil (user.primaryGuild).
 * Server-Profile (Nitro) werden ignoriert, damit sie nichts umgehen können.
 */
function wearsTag(user, guildId, match) {
  const pg = user.primaryGuild;
  if (!pg?.identityEnabled) return false;
  if (!match || match.type === 'guild') {
    return pg.identityGuildId === (match?.id ?? guildId);
  }
  return (pg.tag ?? '').toLowerCase() === match.text.toLowerCase();
}

const memberQueue = new Map();

/**
 * Gibt einem Mitglied die Tag-Rollen bzw. nimmt sie weg. Liefert 'added' | 'removed' | null.
 * Prüfungen für dasselbe Mitglied laufen nacheinander, nie gleichzeitig.
 */
export function applyTagRoles(member, opts) {
  const key = `${member.guild.id}:${member.id}`;
  const prev = memberQueue.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => applyTagRolesNow(member, opts));
  memberQueue.set(key, next);
  next.finally(() => { if (memberQueue.get(key) === next) memberQueue.delete(key); }).catch(() => {});
  return next;
}

async function applyTagRolesNow(member, { fresh = false } = {}) {
  if (member.user.bot) return null;
  const t = getGuild(member.guild.id).tag;
  if (!t.enabled || t.roleIds.length === 0) return null;

  const roles = usableRoles(member.guild, t.roleIds);
  if (roles.length === 0) return null;

  // Bei Events das globale Profil frisch von Discord holen statt den Cache zu nutzen
  let user = fresh ? await member.client.users.fetch(member.id, { force: true }) : member.user;

  if (wearsTag(user, member.guild.id, t.match)) {
    const missing = roles.filter((r) => !member.roles.cache.has(r.id));
    if (missing.length === 0) return null;
    await member.roles.add(missing, 'Server-Tag wird getragen');
    return 'added';
  }

  const extra = roles.filter((r) => member.roles.cache.has(r.id));
  if (extra.length === 0) return null;

  // Bevor Rollen weggenommen werden: mit frischen Daten gegenprüfen,
  // damit niemand wegen veralteter Cache-Daten fälschlich Rollen verliert.
  if (!fresh) {
    user = await member.client.users.fetch(member.id, { force: true });
    if (wearsTag(user, member.guild.id, t.match)) return null;
  }

  await member.roles.remove(extra, 'Server-Tag wird nicht mehr getragen');
  return 'removed';
}

/** Rollen, die der Bot wirklich vergeben kann (keine @everyone-, Bot- oder Booster-Rollen). */
function usableRoles(guild, roleIds) {
  return roleIds
    .map((id) => guild.roles.cache.get(id))
    .filter((r) => r && r.id !== guild.id && !r.managed && r.editable);
}

const runningSyncs = new Map();

/** Prüft alle Mitglieder eines Servers. Läuft pro Server nie doppelt gleichzeitig. */
export function syncGuild(guild) {
  if (runningSyncs.has(guild.id)) return runningSyncs.get(guild.id);
  const p = doSync(guild).finally(() => runningSyncs.delete(guild.id));
  runningSyncs.set(guild.id, p);
  return p;
}

async function doSync(guild) {
  const t = getGuild(guild.id).tag;
  if (!t.enabled || t.roleIds.length === 0) return { added: 0, removed: 0 };

  const members = await guild.members.fetch();
  let added = 0;
  let removed = 0;
  for (const member of members.values()) {
    try {
      const r = await applyTagRoles(member);
      if (r === 'added') added++;
      if (r === 'removed') removed++;
    } catch (err) {
      console.error(`Rollen für ${member.user.tag} fehlgeschlagen:`, err.message);
    }
  }
  return { added, removed };
}

// ---------- Dashboard ----------

function describeMatch(match, guild) {
  if (!match || (match.type === 'guild' && match.id === guild.id)) return 'Tag dieses Servers';
  if (match.type === 'guild') return `Tag von Server \`${match.id}\``;
  return `Tag-Text \`${match.text}\``;
}

export function buildDashboard(guild) {
  const t = getGuild(guild.id).tag;

  const usable = new Set(usableRoles(guild, t.roleIds).map((r) => r.id));
  const unmanageable = t.roleIds.filter((id) => !usable.has(id));

  const embed = new EmbedBuilder()
    .setTitle('🏷️ Server-Tag Dashboard')
    .setColor(t.enabled ? 0x57f287 : 0xed4245)
    .setDescription('Mitglieder, die den eingestellten Server-Tag tragen, bekommen automatisch die ausgewählten Rollen. Nehmen sie ihn ab, werden die Rollen wieder entfernt.')
    .addFields(
      { name: 'Status', value: t.enabled ? '🟢 Aktiv' : '🔴 Inaktiv', inline: true },
      { name: 'Server-Tag', value: describeMatch(t.match, guild), inline: true },
      { name: 'Rollen', value: t.roleIds.length ? t.roleIds.map((id) => `<@&${id}>`).join(', ') : 'Keine ausgewählt' },
    );

  if (unmanageable.length) {
    embed.addFields({
      name: '⚠️ Achtung',
      value: `Diese Rollen kann ich nicht vergeben (gelöscht, @everyone, Bot-/Booster-Rolle, oder meine Rolle steht nicht darüber bzw. mir fehlt „Rollen verwalten“):${unmanageable.map((id) => `<@&${id}>`).join(', ')}`,
    });
  }

  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId('tag:roles')
    .setPlaceholder('Rollen auswählen …')
    .setMinValues(0)
    .setMaxValues(25)
    .setDefaultRoles(t.roleIds);

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tag:match').setLabel('Server-Tag festlegen').setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tag:toggle')
      .setLabel(t.enabled ? 'Deaktivieren' : 'Aktivieren')
      .setStyle(t.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder().setCustomId('tag:sync').setLabel('Jetzt synchronisieren').setStyle(ButtonStyle.Secondary),
  );

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(roleSelect), buttons],
  };
}

export async function handleSetupTag(interaction) {
  await interaction.reply({ ...buildDashboard(interaction.guild), ...EPHEMERAL });
}

/** Verarbeitet Klicks im Dashboard (Menü, Buttons, Modal). */
export async function handleTagComponent(interaction) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ content: '❌ Dafür brauchst du die Berechtigung „Server verwalten“.', ...EPHEMERAL });
  }

  const guild = interaction.guild;
  const t = getGuild(guild.id).tag;

  switch (interaction.customId) {
    case 'tag:roles': {
      t.roleIds = [...interaction.values];
      save();
      await interaction.update(buildDashboard(guild));
      if (t.enabled) syncGuild(guild).catch(console.error);
      return;
    }

    case 'tag:toggle': {
      t.enabled = !t.enabled;
      save();
      await interaction.update(buildDashboard(guild));
      if (t.enabled) syncGuild(guild).catch(console.error);
      return;
    }

    case 'tag:sync': {
      await interaction.deferUpdate();
      if (!t.enabled) {
        return interaction.followUp({ content: 'ℹ️ Das System ist deaktiviert.', ...EPHEMERAL });
      }
      const { added, removed } = await syncGuild(guild);
      return interaction.followUp({
        content: `✅ Synchronisiert: ${added} Mitglied(er) haben Rollen bekommen, ${removed} haben sie verloren.`,
        ...EPHEMERAL,
      });
    }

    case 'tag:match': {
      const current = t.match?.type === 'text' ? t.match.text : t.match?.id && t.match.id !== guild.id ? t.match.id : '';
      const modal = new ModalBuilder()
        .setCustomId('tag:matchModal')
        .setTitle('Server-Tag festlegen')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('value')
              .setLabel('Server-ID oder Tag-Text')
              .setPlaceholder('Leer lassen = Tag dieses Servers')
              .setStyle(TextInputStyle.Short)
              .setRequired(false)
              .setMaxLength(32)
              .setValue(current),
          ),
        );
      return interaction.showModal(modal);
    }

    case 'tag:matchModal': {
      const value = interaction.fields.getTextInputValue('value').trim();
      if (!value) t.match = { type: 'guild', id: guild.id };
      else if (/^\d{17,20}$/.test(value)) t.match = { type: 'guild', id: value };
      else t.match = { type: 'text', text: value };
      save();
      await interaction.update(buildDashboard(guild));
      if (t.enabled) syncGuild(guild).catch(console.error);
      return;
    }
  }
}
