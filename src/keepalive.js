import http from 'node:http';

const PING_INTERVAL_MS = 10 * 60 * 1000; // alle 10 Minuten (Render schläft nach 15 Minuten ohne Traffic ein)

/**
 * Startet einen kleinen Webserver (Render erwartet, dass ein Web Service auf PORT antwortet)
 * und pingt die eigene öffentliche Adresse regelmäßig an, damit der Free-Service nicht einschläft.
 * Läuft nur, wenn PORT gesetzt ist – auf dem eigenen PC passiert nichts.
 */
export function startKeepAlive(env = process.env) {
  if (!env.PORT) return null;

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Legacy Client läuft ✅');
  });
  server.listen(Number(env.PORT), () => console.log(`🌐 Webserver läuft auf Port ${env.PORT}`));

  const url = env.RENDER_EXTERNAL_URL;
  let timer = null;
  if (url) {
    timer = setInterval(() => {
      fetch(url).catch((err) => console.error('Selbst-Ping fehlgeschlagen:', err.message));
    }, PING_INTERVAL_MS);
    console.log(`🔁 Selbst-Ping alle 10 Minuten an ${url}`);
  }
  return { server, timer };
}
