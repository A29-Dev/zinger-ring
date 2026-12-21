import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { attachIo } from './io';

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
const { rooms } = attachIo(http, { hostToken, publicUrl });

app.get('/healthz', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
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

http.listen(port, () => {
  console.log(`Zinger Ring server on :${port} (public ${publicUrl})`);
});
