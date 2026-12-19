import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AttachmentBuilder, ChannelType, PermissionFlagsBits } from 'discord.js';

/*
 * Speicher für Einstellungen und die Download-Datei.
 *
 * Zwei Modi:
 *  - "local":   alles im Ordner data/ (zum Testen auf dem eigenen PC)
 *  - "discord": alles in einem privaten Discord-Channel. Nötig auf Hostern wie Render,
 *               deren Dateisystem bei jedem Neustart gelöscht wird.
 *
 * Der Discord-Modus ist aktiv, wenn STORAGE_CHANNEL_ID gesetzt ist oder der Bot auf Render läuft.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

export const STORAGE_CHANNEL_NAME = 'legacy-client-daten';
const CONFIG_FILE_NAME = 'legacy-client-config.json';

let db = { guilds: {} };
let mode = 'local';
let storageChannel = null;
let configMessageId = null;
let saveTimer = null;
let saveChain = Promise.resolve();
const fileCache = new Map(); // messageId -> Buffer

export function getMode() {
  return mode;
}

/** Liefert (und erstellt bei Bedarf) die Einstellungen eines Servers. */
export function getGuild(guildId) {
  db.guilds[guildId] ??= {};
  const g = db.guilds[guildId];
  g.download ??= { fileName: null, filePath: null, roleId: null };
  g.download.cleanChannelId ??= null;
  g.download.fileMessageId ??= null;
  g.tag ??= { enabled: false, roleIds: [], match: null };
  return g;
}

// ---------- Start ----------

export async function initStorage(client, env = process.env) {
  const useDiscord = Boolean(env.STORAGE_CHANNEL_ID || env.RENDER);
  if (!useDiscord) {
    mode = 'local';
    fs.mkdirSync(FILES_DIR, { recursive: true });
    if (fs.existsSync(CONFIG_PATH)) db = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    console.log('💾 Speicher: lokal (Ordner data/)');
    return;
  }

  mode = 'discord';
  storageChannel = env.STORAGE_CHANNEL_ID
    ? await client.channels.fetch(env.STORAGE_CHANNEL_ID)
    : await findOrCreateStorageChannel(client);
  if (!storageChannel?.isTextBased?.()) {
    throw new Error('Speicher-Channel nicht gefunden. Prüfe STORAGE_CHANNEL_ID.');
  }

  // Neueste Config-Nachricht des Bots suchen
  const messages = await storageChannel.messages.fetch({ limit: 100 });
  const configMsg = [...messages.values()]
    .filter((m) => m.author.id === client.user.id && m.attachments.some((a) => a.name === CONFIG_FILE_NAME))
    .sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];

  if (configMsg) {
    const att = configMsg.attachments.find((a) => a.name === CONFIG_FILE_NAME);
    const res = await fetch(att.url);
    if (!res.ok) throw new Error(`Einstellungen konnten nicht geladen werden (HTTP ${res.status})`);
    db = JSON.parse(await res.text());
    configMessageId = configMsg.id;
  }
  console.log(`💾 Speicher: Discord-Channel #${storageChannel.name}${configMsg ? ' (Einstellungen geladen)' : ' (noch leer)'}`);
}

/** Sucht den Speicher-Channel auf dem ersten Server oder legt ihn privat an. */
async function findOrCreateStorageChannel(client) {
  const guild = client.guilds.cache.first();
  if (!guild) throw new Error('Der Bot ist auf keinem Server – Speicher-Channel kann nicht angelegt werden.');

  const channels = await guild.channels.fetch();
  const existing = channels.find((c) => c?.name === STORAGE_CHANNEL_NAME && c.type === ChannelType.GuildText);
  if (existing) return existing;

  return guild.channels.create({
    name: STORAGE_CHANNEL_NAME,
    type: ChannelType.GuildText,
    topic: '⚠️ Speicher von Legacy Client – Nachrichten hier NICHT löschen, sonst gehen Einstellungen und Download-Datei verloren.',
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
    ],
    reason: 'Speicher für Legacy Client',
  });
}

// ---------- Speichern ----------

/** Speichert die Einstellungen. Im Discord-Modus kurz gesammelt, damit nicht jede Änderung eine Nachricht erzeugt. */
export function save() {
  if (mode === 'local') {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${CONFIG_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, CONFIG_PATH);
    return Promise.resolve();
  }
  clearTimeout(saveTimer);
  return new Promise((resolve) => {
    saveTimer = setTimeout(() => {
      saveChain = saveChain.then(writeConfigMessage).catch((err) => console.error('Speichern fehlgeschlagen:', err.message));
      saveChain.then(resolve);
    }, 1000);
  });
}

async function writeConfigMessage() {
  const msg = await storageChannel.send({
    content: '⚙️ Einstellungen (nicht löschen)',
    files: [new AttachmentBuilder(Buffer.from(JSON.stringify(db, null, 2)), { name: CONFIG_FILE_NAME })],
  });
  const old = configMessageId;
  configMessageId = msg.id;
  if (old) await storageChannel.messages.delete(old).catch(() => {});
}

// ---------- Download-Datei ----------

function safeFileName(name) {
  let safe = path.basename(name).replace(/[^\w.\- ]/g, '_');
  if (!safe || /^\.+$/.test(safe)) safe = 'datei';
  return safe;
}

/**
 * Lädt einen Discord-Anhang herunter und speichert ihn dauerhaft
 * (Discord-Anhang-Links laufen nach einiger Zeit ab).
 * Gibt die Felder zurück, die in die Einstellungen geschrieben werden.
 */
export async function storeAttachment(guildId, attachment) {
  // Erst herunterladen – die alte Datei wird nur ersetzt, wenn das klappt
  const res = await fetch(attachment.url);
  if (!res.ok) throw new Error(`Datei konnte nicht von Discord geladen werden (HTTP ${res.status})`);
  const data = Buffer.from(await res.arrayBuffer());
  const fileName = safeFileName(attachment.name);

  if (mode === 'local') {
    const dir = path.join(FILES_DIR, guildId);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, data);
    return { fileName, filePath, fileMessageId: null };
  }

  const old = getGuild(guildId).download.fileMessageId;
  const msg = await storageChannel.send({
    content: `📦 Download-Datei für Server ${guildId} (nicht löschen)`,
    files: [new AttachmentBuilder(data, { name: fileName })],
  });
  fileCache.set(msg.id, data);
  if (old) {
    fileCache.delete(old);
    await storageChannel.messages.delete(old).catch(() => {});
  }
  return { fileName, filePath: null, fileMessageId: msg.id };
}

/** Liefert den Inhalt der Download-Datei als Buffer oder null, wenn keine da ist. */
export async function loadDownloadFile(cfg) {
  if (mode === 'local') {
    if (!cfg.filePath || !fs.existsSync(cfg.filePath)) return null;
    return fs.readFileSync(cfg.filePath);
  }
  if (!cfg.fileMessageId) return null;
  if (fileCache.has(cfg.fileMessageId)) return fileCache.get(cfg.fileMessageId);

  const msg = await storageChannel.messages.fetch(cfg.fileMessageId).catch(() => null);
  const att = msg?.attachments.first();
  if (!att) return null;
  const res = await fetch(att.url);
  if (!res.ok) return null;
  const data = Buffer.from(await res.arrayBuffer());
  fileCache.set(cfg.fileMessageId, data);
  return data;
}

// Nur für Tests
export function _resetForTests() {
  db = { guilds: {} };
  mode = 'local';
  storageChannel = null;
  configMessageId = null;
  fileCache.clear();
}
