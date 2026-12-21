import { MemoryStore } from './memory';
import { SupabaseStore } from './supabase';
import type { Store } from './types';

export * from './types';
export { MemoryStore } from './memory';
export { WriteQueue } from './queue';

export function makeStore(env: NodeJS.ProcessEnv = process.env): Store {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) return new SupabaseStore(url, key);
  console.warn('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: games are kept in memory only (no resume after restart)');
  return new MemoryStore();
}
