import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@zinger/shared';

export type HostSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function connect(serverUrl: string): HostSocket {
  return io(serverUrl, { transports: ['websocket'], reconnectionDelayMax: 3000 });
}
