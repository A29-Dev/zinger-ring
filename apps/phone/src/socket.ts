import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@zinger/shared';

// Same origin: the game server serves this page in production, Vite proxies in dev.
export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
  transports: ['websocket', 'polling'],
  reconnectionDelayMax: 3000,
});

export function deviceToken(): string {
  let t = localStorage.getItem('zr.device');
  if (!t) {
    t = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem('zr.device', t);
  }
  return t;
}

export const vibrate = (ms: number | number[]) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* iOS Safari has no vibrate */
  }
};
