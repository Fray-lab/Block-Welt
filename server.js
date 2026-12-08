const fs = require('fs');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const FILE = process.env.WORLD_FILE || 'world.json';
const CONFIG = {
  seed: process.env.SEED || 'blockwelt',
  type: 'normal',
  trees: 0.985,
  biomes: true,
  caves: true,
  start: 'morning',
  cycle: true,
  gm: 'survival'
};

// Blockänderungen: "cx,cz" -> Map(lokaler Index -> id | meta << 8), wie im Spiel
const edits = new Map();
if (fs.existsSync(FILE)) {
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const k in raw) edits.set(k, new Map(raw[k]));
  console.log('Welt geladen:', edits.size, 'Chunks');
}

function save() {
  const out = {};
  for (const [k, m] of edits) out[k] = [...m];
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(out));
  fs.renameSync(FILE + '.tmp', FILE);
}
setInterval(save, 15000);
process.on('SIGTERM', () => { save(); process.exit(0); });

const wss = new WebSocketServer({ port: PORT });
let nextId = 1;
const names = new Map(); // ws -> Name

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(obj, except) {
  const s = JSON.stringify(obj);
  for (const ws of wss.clients) {
    if (ws !== except && ws.readyState === 1) ws.send(s);
  }
}

wss.on('connection', ws => {
  const id = nextId++;
  names.set(ws, 'Spieler' + id);

  const snap = {};
  for (const [k, m] of edits) snap[k] = [...m];
  send(ws, { t: 'hello', id, config: CONFIG, edits: snap });

  ws.on('message', data => {
    let m;
    try { m = JSON.parse(data); } catch { return; }

    if (m.t === 'name' && typeof m.name === 'string') {
      names.set(ws, m.name.slice(0, 16));
    } else if (m.t === 'p') {
      broadcast({ t: 'p', id, name: names.get(ws), x: m.x, y: m.y, z: m.z, yaw: m.yaw }, ws);
    } else if (m.t === 'b') {
      const { x, y, z, v } = m;
      if (![x, y, z, v].every(Number.isInteger) || y < 0 || y >= 384 || v < 0 || v > 65535) return;
      const k = (x >> 4) + ',' + (z >> 4);
      const i = (x & 15) + (z & 15) * 16 + y * 256;
      if (!edits.has(k)) edits.set(k, new Map());
      edits.get(k).set(i, v);
      broadcast({ t: 'b', x, y, z, v }, ws);
    }
  });

  ws.on('close', () => {
    names.delete(ws);
    broadcast({ t: 'leave', id });
  });
});

console.log('Server läuft auf Port', PORT);