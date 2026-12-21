import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Assistant } from './ai/assistant';
import { attachIo } from './io';
import { Voicebox } from './show/tts';
import { Writer } from './show/writer';
import { makeStore } from './store';
import { supabaseClips } from './store/clips';

const port = Number(process.env.PORT ?? 3001);
const hostToken = process.env.HOST_TOKEN;
if (!hostToken) {
  console.error('HOST_TOKEN is not set');
  process.exit(1);
}
const publicUrl =
  process.env.PUBLIC_URL ??
  (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`);

const app = express();
const http = createServer(app);
const store = makeStore();
// The live MC needs ElevenLabs to speak; without Claude it falls back to stock lines.
const show = process.env.ELEVENLABS_API_KEY
  ? { voice: new Voicebox(process.env.ELEVENLABS_API_KEY, { cacheDir: process.env.TTS_CACHE_DIR, remote: supabaseClips() }), writer: new Writer(process.env.ANTHROPIC_API_KEY) }
  : null;
// Claude backstage works with or without the voice: fresh prompts, safety answers, moderation.
const ai = new Assistant(process.env.ANTHROPIC_API_KEY);
const { rooms, resume } = attachIo(http, { hostToken, publicUrl, store, show, ai });

const hostAuth: express.RequestHandler = (req, res, next) => {
  const given = req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (given !== hostToken) return void res.status(401).json({ error: 'host token required' });
  next();
};

// Game history for the host app.
app.get('/api/history', hostAuth, async (req, res) => {
  try {
    res.json(await store.listGames(Math.min(Number(req.query.limit ?? 30) || 30, 100)));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});
app.get('/api/history/:id', hostAuth, async (req, res) => {
  try {
    const g = await store.getGame(String(req.params.id));
    if (!g) return void res.status(404).json({ error: 'not found' });
    res.json(g);
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

app.get('/healthz', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, store: store.kind, ai: ai.enabled, mc: show ? (show.writer.enabled ? 'live' : 'stock-lines') : 'off' });
});

// The MC's generated audio (ids are hashes of the request; unguessable enough and harmless).
app.get('/tts/:id.mp3', async (req, res) => {
  const buf = (await show?.voice.load(String(req.params.id))) ?? null;
  if (!buf) return void res.status(404).end();
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.end(buf);
});

// Serve the phone client build (apps/phone/dist) on the same domain.
const here = path.dirname(fileURLToPath(import.meta.url));
const phoneDist = process.env.PHONE_DIST ?? path.resolve(here, '../../phone/dist');
if (existsSync(phoneDist)) {
  app.use(express.static(phoneDist, { index: false, maxAge: '1h' }));
  app.get(['/', '/join', '/join/:code'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(phoneDist, 'index.html'));
  });
} else {
  console.warn(`Phone build not found at ${phoneDist}; run the phone dev server instead`);
}

resume()
  .then((n) => n && console.log(`Resumed ${n} game(s) from the last run`))
  .catch((e) => console.error('Resume failed:', e))
  .finally(() => {
    http.listen(port, () => {
      console.log(`Zinger Ring server on :${port} (public ${publicUrl}, store: ${store.kind})`);
    });
  });

// On redeploy/shutdown: save every running game, wait for writes, then exit.
// The next server process resumes them.
let shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${sig}: saving ${rooms.size} room(s)…`);
    const done = Promise.all([...rooms.values()].map((r) => r.saveNow()));
    await Promise.race([done, new Promise((r) => setTimeout(r, 8000))]);
    process.exit(0);
  });
}
