const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const WORLD_FILE = process.env.WORLD_FILE || 'world.json';
const PLAYER_FILE = process.env.PLAYER_FILE || 'players.json';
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

// Blockänderungen: "cx,cz" -> Map(lokaler Index -> id | meta << 8)
const edits = new Map();
if (fs.existsSync(WORLD_FILE)) {
  const raw = JSON.parse(fs.readFileSync(WORLD_FILE, 'utf8'));
  for (const k in raw) edits.set(k, new Map(raw[k]));
  console.log('Welt geladen:', edits.size, 'Chunks');
}

// Spielerkonten: Login-Code -> { name, x, y, z, yaw, inv, armor, hp }
const players = new Map();
if (fs.existsSync(PLAYER_FILE)) {
  const raw = JSON.parse(fs.readFileSync(PLAYER_FILE, 'utf8'));
  for (const k in raw) players.set(k, raw[k]);
  console.log('Spieler geladen:', players.size);
}

function writeJson(file, obj) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(obj));
  fs.renameSync(file + '.tmp', file);
}
function save() {
  const out = {};
  for (const [k, m] of edits) out[k] = [...m];
  writeJson(WORLD_FILE, out);
  writeJson(PLAYER_FILE, Object.fromEntries(players));
}
setInterval(save, 15000);
process.on('SIGTERM', () => { save(); process.exit(0); });

// Login-Code: 6 Zeichen ohne verwechselbare Buchstaben
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  let c;
  do {
    c = '';
    for (const b of crypto.randomBytes(6)) c += CODE_CHARS[b % CODE_CHARS.length];
  } while (players.has(c));
  return c;
}

const sessions = new Map(); // Code -> ws (nur wer gerade online ist)
let nextSid = 1;             // kurzer Sitzungs-ID für die Anzeige, nicht der Code

const wss = new WebSocketServer({ port: PORT });

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(obj, except) {
  const s = JSON.stringify(obj);
  for (const ws of wss.clients) {
    if (ws !== except && ws.readyState === 1 && ws.code) ws.send(s);
  }
}

function login(ws, m) {
  let code = typeof m.code === 'string' ? m.code.trim().toUpperCase() : '';
  let isNew = false;
  if (code) {
    if (!players.has(code)) return send(ws, { t: 'err', msg: 'Code unbekannt' });
    if (sessions.has(code)) return send(ws, { t: 'err', msg: 'Dieser Spieler ist schon online' });
  } else {
    const name = typeof m.name === 'string' ? m.name.trim().slice(0, 16) : '';
    code = newCode();
    isNew = true;
    players.set(code, {
      name: name || 'Spieler', x: null, y: null, z: null, yaw: 0,
      inv: null, armor: null, hp: 20
    });
  }

  const r = players.get(code);
  ws.code = code;
  ws.sid = nextSid++;
  sessions.set(code, ws);

  const snap = {};
  for (const [k, mp] of edits) snap[k] = [...mp];
  send(ws, {
    t: 'hello', sid: ws.sid, code, isNew, config: CONFIG, edits: snap,
    you: { x: r.x, y: r.y, z: r.z, yaw: r.yaw, inv: r.inv, armor: r.armor, hp: r.hp }
  });
}

wss.on('connection', ws => {
  ws.code = null;

  ws.on('message', data => {
    let m;
    try { m = JSON.parse(data); } catch { return; }

    // Vor dem Login nur Login-Anfragen annehmen
    if (!ws.code) {
      if (m.t === 'login') login(ws, m);
      return;
    }
    const r = players.get(ws.code);

    if (m.t === 'p') {
      if (![m.x, m.y, m.z, m.yaw].every(Number.isFinite)) return;
      r.x = m.x; r.y = m.y; r.z = m.z; r.yaw = m.yaw;
      broadcast({ t: 'p', id: ws.sid, name: r.name, x: m.x, y: m.y, z: m.z, yaw: m.yaw }, ws);
    }
    else if (m.t === 'save') {
      if (Array.isArray(m.inv) && m.inv.length === 36) r.inv = m.inv;
      if (Array.isArray(m.armor) && m.armor.length === 4) r.armor = m.armor;
      if (Number.isFinite(m.hp)) r.hp = Math.max(0, Math.min(20, m.hp));
    }
    else if (m.t === 'b') {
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
    if (!ws.code) return;
    sessions.delete(ws.code);
    broadcast({ t: 'leave', id: ws.sid });
    save();   // Standort und Inventar sofort sichern
  });
});

console.log('Server läuft auf Port', PORT);
