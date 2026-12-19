import 'dotenv/config';
import { Client, GatewayIntentBits, ActivityType, Events, MessageFlags } from 'discord.js';
import { commands } from './src/commands.js';
import { handleDownload, handleAdminDownload, handleCleanChannel } from './src/download.js';
import { handleSetupTag, handleTagComponent, applyTagRoles, syncGuild } from './src/tag.js';
import { initStorage } from './src/storage.js';
import { startKeepAlive } from './src/keepalive.js';

const SYNC_INTERVAL_MS = 5 * 60 * 1000; // alle 5 Minuten zusätzlich alle Mitglieder prüfen

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages],
});

async function registerCommands(guild) {
  try {
    await guild.commands.set(commands);
  } catch (err) {
    console.error(`Befehle für ${guild.name} konnten nicht registriert werden:`, err.message);
  }
}

async function syncAll() {
  for (const guild of client.guilds.cache.values()) {
    try {
      await syncGuild(guild);
    } catch (err) {
      console.error(`Tag-Sync für ${guild.name} fehlgeschlagen:`, err.message);
    }
  }
}

let ready = false;

client.once(Events.ClientReady, async (c) => {
  console.log(`Legacy Client ist online als ${c.user.tag}`);
  c.user.setActivity('Legacy Client', { type: ActivityType.Playing });

  try {
    await initStorage(c);
  } catch (err) {
    console.error('❌ Speicher konnte nicht geladen werden:', err.message);
    console.error('   Tipp: Der Bot braucht das Recht „Kanäle verwalten“, um #legacy-client-daten anzulegen, oder setze STORAGE_CHANNEL_ID.');
    process.exit(1);
  }
  ready = true;

  for (const guild of c.guilds.cache.values()) await registerCommands(guild);

  await syncAll();
  setInterval(syncAll, SYNC_INTERVAL_MS);
});

client.on(Events.GuildCreate, registerCommands);

// Download-Channel sauber halten: jede normale Nachricht wird gelöscht
client.on(Events.MessageCreate, (message) => ready && handleCleanChannel(message).catch(console.error));

// Server-Tag an- oder abgelegt / neues Mitglied
client.on(Events.GuildMemberUpdate, (_old, member) => ready && applyTagRoles(member, { fresh: true }).catch(console.error));
client.on(Events.GuildMemberAdd, (member) => ready && applyTagRoles(member, { fresh: true }).catch(console.error));

// Änderungen am globalen Profil (z. B. Tag abgelegt) auf allen Servern prüfen
client.on(Events.UserUpdate, async (_old, user) => {
  if (!ready) return;
  for (const guild of client.guilds.cache.values()) {
    const member = guild.members.cache.get(user.id);
    if (member) await applyTagRoles(member, { fresh: true }).catch(console.error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!ready) {
    if (interaction.isRepliable()) {
      await interaction.reply({ content: '⏳ Der Bot startet gerade, versuch es in ein paar Sekunden nochmal.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
    return;
  }
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 'download') return await handleDownload(interaction);
      if (interaction.commandName === 'admindownload') return await handleAdminDownload(interaction);
      if (interaction.commandName === 'setuptag') return await handleSetupTag(interaction);
    }

    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && interaction.customId.startsWith('tag:')) {
      return await handleTagComponent(interaction);
    }
  } catch (err) {
    console.error(err);
    const msg = { content: `❌ Fehler: ${err.message}`, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(msg).catch(() => {});
    else if (interaction.isRepliable()) await interaction.reply(msg).catch(() => {});
  }
});

// Fehler loggen statt den Bot abstürzen zu lassen
process.on('unhandledRejection', (err) => console.error('Unbehandelter Fehler:', err));
client.on(Events.Error, (err) => console.error('Client-Fehler:', err));

// Webserver + Selbst-Ping (nur auf Hostern wie Render, die einen Port erwarten)
startKeepAlive();

if (!process.env.DISCORD_TOKEN) {
  console.error('❌ Kein Token gefunden. Leg eine .env-Datei an mit: DISCORD_TOKEN=dein-token');
  process.exit(1);
}

client.login(process.env.DISCORD_TOKEN).catch((err) => {
  if (err.message?.includes('disallowed intents')) {
    console.error('❌ Schalte im Developer Portal unter "Bot" den "Server Members Intent" ein.');
  } else {
    console.error('❌ Login fehlgeschlagen:', err.message);
  }
  process.exit(1);
});
