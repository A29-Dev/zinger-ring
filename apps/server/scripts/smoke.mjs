// Dev smoke test (bots): HOST_TOKEN=... node scripts/smoke.mjs <url> start | resume <CODE>
import { io } from 'socket.io-client';
const [url, mode, code] = process.argv.slice(2);
const s = io(url, { transports: ['websocket'] });
const seen = [];
const log = (st) => { const p = st.game ? `${st.game.phase}:r${st.game.round}:m${st.game.matchup?.index ?? '-'}` : 'lobby'; if (seen.at(-1) !== p) { seen.push(p); console.log(p); } return st; };
if (mode === 'start') {
  s.emit('host:createRoom', { hostToken: process.env.HOST_TOKEN, settings: { mainRounds: 2, answerSeconds: 30, voteSeconds: 6 } }, (r) => {
    console.log('ROOM', r.data.code); s.emit('host:addBots', { count: 4 }); setTimeout(() => s.emit('host:startGame'), 500);
  });
  s.on('room:state', (st) => { log(st); if (st.game?.phase === 'voting' && st.game.matchup?.index === 1) { console.log('STOP_HERE'); process.exit(0); } });
} else {
  s.on('connect', () => s.emit('host:resume', { hostToken: process.env.HOST_TOKEN, code }, (r) => console.log('RESUME', JSON.stringify(r))));
  s.on('room:state', (st) => { log(st); if (st.game?.phase === 'gameOver') { console.log('SCORES', JSON.stringify(st.game.scores)); process.exit(0); } });
}
setTimeout(() => { console.log('TIMEOUT', seen.join(' ')); process.exit(1); }, 240000);
