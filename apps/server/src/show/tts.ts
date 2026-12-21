import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A shared store for clips (Supabase Storage), so a restart or a new server never pays for the same line twice. */
export interface ClipStore {
  get(id: string): Promise<Buffer | null>;
  put(id: string, buf: Buffer): Promise<void>;
}

/**
 * Speech, dialogue and sound effects from ElevenLabs.
 * Every clip is keyed by a hash of its request, kept in memory (LRU) and on disk, and served at /tts/<id>.mp3,
 * so repeated lines cost nothing. ElevenLabs limits the account to a few parallel requests, shared by
 * every room on this server; live reactions jump ahead of work made in advance.
 */
export class Voicebox {
  private mem = new Map<string, Buffer>();
  private running = 0;
  private waiting: { prio: number; go: () => void }[] = [];
  private dir: string;

  constructor(
    private apiKey: string,
    private opts: { concurrency?: number; cacheDir?: string; maxMem?: number; remote?: ClipStore | null } = {},
  ) {
    this.dir = opts.cacheDir ?? join(tmpdir(), 'zinger-tts');
    mkdirSync(this.dir, { recursive: true });
  }

  get(id: string): Buffer | null {
    if (!/^[a-f0-9]{32}$/.test(id)) return null;
    const hit = this.mem.get(id);
    if (hit) return hit;
    const f = join(this.dir, `${id}.mp3`);
    if (!existsSync(f)) return null;
    const buf = readFileSync(f);
    this.remember(id, buf);
    return buf;
  }

  /** Like get(), but also looks in the shared store (for the /tts route after a restart). */
  async load(id: string): Promise<Buffer | null> {
    const local = this.get(id);
    if (local || !/^[a-f0-9]{32}$/.test(id) || !this.opts.remote) return local;
    const buf = await this.opts.remote.get(id).catch(() => null);
    if (buf) this.keep(id, buf);
    return buf;
  }

  private keep(id: string, buf: Buffer) {
    this.remember(id, buf);
    try {
      writeFileSync(join(this.dir, `${id}.mp3`), buf);
    } catch {
      /* the disk cache is only a cache */
    }
  }

  speak(text: string, voiceId: string, model: string, prio = 1) {
    return this.make(prio, `/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      text,
      model_id: model,
      ...(model === 'eleven_v3' ? {} : { voice_settings: { stability: 0.35, similarity_boost: 0.8, style: 0.6 } }),
    });
  }

  dialogue(inputs: { text: string; voice_id: string }[], prio = 0) {
    return this.make(prio, '/v1/text-to-dialogue?output_format=mp3_44100_128', { inputs, model_id: 'eleven_v3' });
  }

  sfx(prompt: string, seconds: number, prio = 1) {
    return this.make(prio, '/v1/sound-generation?output_format=mp3_44100_128', {
      text: prompt,
      duration_seconds: Math.min(6, Math.max(0.5, seconds)),
      prompt_influence: 0.5,
      model_id: 'eleven_text_to_sound_v2',
    });
  }

  /** Returns the clip's id (its URL is `/tts/<id>.mp3`). */
  private async make(prio: number, path: string, body: object): Promise<string> {
    const id = createHash('sha256').update(path).update(JSON.stringify(body)).digest('hex').slice(0, 32);
    if (this.get(id)) return id;
    if (await this.load(id)) return id; // made before, by this server or an earlier one
    await this.slot(prio);
    try {
      if (this.get(id)) return id;
      const buf = await this.post(path, body);
      this.keep(id, buf);
      void this.opts.remote?.put(id, buf).catch((e) => console.warn('[tts] could not save a clip:', (e as Error).message));
      return id;
    } finally {
      this.running--;
      this.next();
    }
  }

  private async post(path: string, body: object): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`https://api.elevenlabs.io${path}`, {
        method: 'POST',
        headers: { 'xi-api-key': this.apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      const msg = (await res.text()).slice(0, 200);
      if (attempt >= 3 || (res.status !== 429 && res.status < 500)) throw new Error(`ElevenLabs ${res.status}: ${msg}`);
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }

  private slot(prio: number): Promise<void> {
    if (this.running < (this.opts.concurrency ?? 2)) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((go) => {
      this.waiting.push({ prio, go: () => (this.running++, go()) });
      this.waiting.sort((a, b) => b.prio - a.prio);
    });
  }

  private next() {
    if (this.running < (this.opts.concurrency ?? 2)) this.waiting.shift()?.go();
  }

  private remember(id: string, buf: Buffer) {
    this.mem.delete(id);
    this.mem.set(id, buf);
    const max = this.opts.maxMem ?? 400;
    while (this.mem.size > max) this.mem.delete(this.mem.keys().next().value!);
  }
}
