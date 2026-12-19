# Legacy Client – Discord Bot

## Befehle

| Befehl | Wer | Was |
|---|---|---|
| `/download` | Mitglieder mit der festgelegten Rolle | Schickt die hinterlegte Datei – nur für dich sichtbar und zusätzlich per DM |
| `/admindownload datei: rolle: kanal: kanal_entfernen:` | „Server verwalten“ | Datei hochladen, Rolle festlegen, Download-Channel festlegen/abschalten. Ohne Optionen: zeigt die aktuellen Einstellungen |
| `/setuptag` | „Server verwalten“ | Dashboard: Rollen auswählen, Server-Tag festlegen, an/aus, synchronisieren |

### Download-Channel
Im Channel, den du mit `kanal:` festlegst, löscht der Bot **jede normale Nachricht sofort** (auch von Admins und anderen Bots). `/download` funktioniert dort trotzdem – die Antwort sieht nur der Nutzer selbst, der Channel bleibt also leer und sauber.

### Server-Tag festlegen (im Dashboard)
- **Leer lassen** → Tag dieses Servers zählt (empfohlen)
- **Server-ID** eingeben → Tag eines anderen Servers zählt
- **Text** eingeben (z. B. `LGCY`) → jeder Tag mit genau diesem Text zählt

Es zählt nur der Tag im **globalen Hauptprofil** – Server-Profile (Nitro) werden ignoriert, damit man das nicht umgehen kann.

Wer den Tag trägt, bekommt die Rollen; wer ihn abnimmt, verliert sie. Der Bot reagiert sofort auf Änderungen und prüft zusätzlich alle 5 Minuten alle Mitglieder.

## Einrichtung

1. Auf https://discord.com/developers/applications eine Application **Legacy Client** anlegen.
2. Unter **Bot**:
   - „Reset Token“ → Token kopieren
   - **Server Members Intent** einschalten (wichtig für die Tag-Rollen!)
3. Unter **OAuth2 → URL Generator** die Scopes `bot` und `applications.commands` wählen, Berechtigungen **Manage Roles**, **Manage Channels**, **Manage Messages**, **Read Message History**, **View Channels**, **Send Messages**, **Attach Files**. Mit der URL den Bot einladen.
4. In den Server-Einstellungen die Rolle des Bots **über** die Rollen ziehen, die er vergeben soll.
5. Im Projektordner:

```bash
cp .env.example .env      # Token in .env eintragen
npm install
npm start
```

Voraussetzung: Node.js 18 oder neuer. Die Befehle erscheinen sofort nach dem Start auf allen Servern des Bots.

## Hinweise
- Einstellungen und die hochgeladene Datei liegen im Ordner `data/`. Den Ordner nicht löschen.
- Bots dürfen Dateien bis ca. 10 MB verschicken (auf geboosteten Servern mehr).
- Die `.env` mit dem Token niemals teilen oder hochladen.

## Hosting auf Render (kostenlos)

Der Bot läuft auf Render als **Free Web Service**:

- Ein kleiner Webserver antwortet auf Render's Port, und der Bot pingt sich alle 10 Minuten selbst an, damit er nicht einschläft (Render legt Free-Services nach 15 Minuten ohne Traffic schlafen).
- Render löscht bei jedem Neustart alle Dateien. Deshalb speichert der Bot Einstellungen und Download-Datei dort im privaten Channel **#legacy-client-daten**, den er selbst anlegt. **Nachrichten in diesem Channel nicht löschen.**
- Der Bot braucht dafür einmalig das Recht **Kanäle verwalten** (oder du legst selbst einen privaten Channel an und trägst dessen ID als `STORAGE_CHANNEL_ID` ein).

Einrichtung: Auf Render **New → Blueprint** wählen, dieses Repo auswählen und bei `DISCORD_TOKEN` den Bot-Token eintragen. Die Datei `render.yaml` erledigt den Rest.

Hinweis: Render kann Free-Services jederzeit neu starten; der Bot ist dann nach ca. 1 Minute wieder da.
