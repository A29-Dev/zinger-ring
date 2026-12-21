import { createClient } from '@supabase/supabase-js';
import type { ClipStore } from '../show/tts';

const BUCKET = 'zinger-tts';

/** The MC's audio clips in Supabase Storage (private bucket; only the service role reaches it). */
export function supabaseClips(env: NodeJS.ProcessEnv = process.env): ClipStore | null {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const db = createClient(url, key, { auth: { persistSession: false } });
  return {
    async get(id) {
      const { data, error } = await db.storage.from(BUCKET).download(`${id}.mp3`);
      if (error || !data) return null;
      return Buffer.from(await data.arrayBuffer());
    },
    async put(id, buf) {
      const { error } = await db.storage.from(BUCKET).upload(`${id}.mp3`, buf, { contentType: 'audio/mpeg', upsert: true });
      if (error) throw new Error(error.message);
    },
  };
}
