import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@zinger/shared';

export function makeRoomCode(taken: (code: string) => boolean): string {
  for (let i = 0; i < 1000; i++) {
    let code = '';
    for (let j = 0; j < ROOM_CODE_LENGTH; j++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
    if (!taken(code)) return code;
  }
  throw new Error('No free room codes');
}
