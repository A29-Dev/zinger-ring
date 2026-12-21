#!/usr/bin/env node
// Bake the game's fixed audio with ElevenLabs: music beds, stingers, SFX, ambience and MC lines.
// Usage: ELEVENLABS_API_KEY=... node scripts/bake-audio.mjs [--force] [name ...]
// Prompts live in assets/audio/manifest.json; files go to apps/host/src/renderer/public/audio/.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'assets/audio/manifest.json'), 'utf8'));
const out = join(root, 'apps/host/src/renderer/public/audio');
mkdirSync(out, { recursive: true });
const key = process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error('Set ELEVENLABS_API_KEY');
const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.filter((a) => !a.startsWith('--'));

async function post(path, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://api.elevenlabs.io${path}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify(body),
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const msg = await res.text();
    if (attempt >= 3 || (res.status < 500 && res.status !== 429)) throw new Error(`${res.status} ${msg.slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

const jobs = [];
for (const [name, m] of Object.entries(manifest.music))
  jobs.push([`music_${name}`, () => post('/v1/music?output_format=mp3_44100_128', { prompt: `${m.prompt}. ${manifest.style}.`, music_length_ms: m.ms, force_instrumental: true })]);
for (const [name, s] of Object.entries(manifest.sfx))
  jobs.push([name, () => post('/v1/sound-generation?output_format=mp3_44100_128', { text: s.prompt, duration_seconds: s.s, loop: !!s.loop, prompt_influence: 0.5, model_id: 'eleven_text_to_sound_v2' })]);
for (const [name, text] of Object.entries(manifest.voice))
  jobs.push([name, () => post(`/v1/text-to-speech/${manifest.mcVoice}?output_format=mp3_44100_128`, { text, model_id: 'eleven_v3' })]);

const todo = jobs.filter(([n]) => (only.length === 0 || only.includes(n)) && (force || !existsSync(join(out, `${n}.mp3`))));
console.log(`Baking ${todo.length} of ${jobs.length} files`);
let failed = 0;
const workers = Array.from({ length: 2 }, async () => {
  while (todo.length) {
    const [name, run] = todo.shift();
    try {
      const buf = await run();
      writeFileSync(join(out, `${name}.mp3`), buf);
      console.log(`ok   ${name} (${Math.round(buf.length / 1024)} KB)`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}: ${e.message}`);
    }
  }
});
await Promise.all(workers);
process.exit(failed ? 1 : 0);
