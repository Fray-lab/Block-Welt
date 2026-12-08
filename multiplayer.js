// Blockwelt: Öffentliche Welt (Multiplayer)
// Wird nach dem Spiel geladen und hängt sich an die Funktionen der game.html.
(function () {
  const PUB_URL = 'wss://block-welt.onrender.com';

  let NET = null;          // WebSocket
  let PUBLIC = false;      // true, solange man in der öffentlichen Welt ist
  let myName = 'Spieler';
  const others = new Map(); // Spieler-ID -> { g: THREE.Group }

  const netSend = o => { if (NET && NET.readyState === 1) NET.send(JSON.stringify(o)); };

  // ---------- Verbindung ----------
  function connectPublic() {
    if (NET) return;
    myName = (prompt('Dein Name:', 'Spieler') || 'Spieler').trim().slice(0, 16) || 'Spieler';
    toast('Verbinde mit der öffentlichen Welt …');
    let ws;
    try { ws = new WebSocket(PUB_URL); } catch (e) { toast('Verbindung nicht möglich'); return; }
    NET = ws;
    ws.onopen = () => netSend({ t: 'name', name: myName });
    ws.onmessage = e => { try { onNet(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => {
      if (NET !== ws) return;          // wurde absichtlich geschlossen
      const wasPublic = PUBLIC;
      NET = null; PUBLIC = false; clearOthers();
      if (wasPublic) { toast('Verbindung verloren'); origToTitle(); }
      else toast('Server nicht erreichbar, bitte nochmal versuchen (der Server schläft evtl.)');
    };
  }

  function closeNet() {
    const ws = NET;
    NET = null; PUBLIC = false; clearOthers();
    if (ws) ws.close();
  }

  // ---------- Nachrichten vom Server ----------
  function onNet(m) {
    if (m.t === 'hello') {
      // Blockänderungen als Paare [index, wert] in die flache Form des Spiels bringen
      const flat = {};
      for (const k in m.edits) flat[k] = m.edits[k].flat();
      const c = m.config;
      PUBLIC = true;
      play({
        seed: c.seed, type: c.type, sea: 20, trees: c.trees, cycle: c.cycle,
        start: c.start, gm: c.gm, biomes: c.biomes, caves: c.caves,
        v: 2, edits: flat, pos: null, hp: 20, hv: 2
      });
      cur = null;   // die öffentliche Welt wird nicht lokal gespeichert
      toast('Öffentliche Welt betreten');
    }
    else if (m.t === 'b') applyRemote(m.x, m.y, m.z, m.v);
    else if (m.t === 'p') updateOther(m);
    else if (m.t === 'leave') removeOther(m.id);
  }

  // Fremde Blockänderung übernehmen (ohne sie erneut zu senden)
  function applyRemote(x, y, z, v) {
    const cx = x >> 4, cz = z >> 4, lx = x & 15, lz = z & 15;
    const k = ck(cx, cz), i = lx + lz * CS + y * LAY;
    if (!edits.has(k)) edits.set(k, new Map());
    edits.get(k).set(i, v);
    const c = chunks.get(k);
    if (c) {
      c.d[i] = v & 255; c.m2[i] = v >> 8;
      if (y > c.top) c.top = y;
      mesh(c);
      const rm = (a, b) => { const n = chunks.get(ck(a, b)); if (n && n.m) mesh(n); };
      if (lx === 0) rm(cx - 1, cz);
      if (lx === 15) rm(cx + 1, cz);
      if (lz === 0) rm(cx, cz - 1);
      if (lz === 15) rm(cx, cz + 1);
    }
  }

  // ---------- Andere Spieler ----------
  function updateOther(m) {
    let o = others.get(m.id);
    if (!o) {
      const g = new THREE.Group();
      mbox(g, .6, 1.8, .6, 0x3b7bd6, 0, .9, 0);   // Körper
      mbox(g, .5, .5, .5, 0xe0b08a, 0, 2, 0);     // Kopf
      scene.add(g);
      o = { g };
      others.set(m.id, o);
    }
    o.g.position.set(m.x, m.y, m.z);
    o.g.rotation.y = m.yaw;
  }

  function removeOther(id) {
    const o = others.get(id);
    if (!o) return;
    scene.remove(o.g);
    o.g.traverse(x => { if (x.geometry) x.geometry.dispose(); });
    others.delete(id);
  }

  function clearOthers() { for (const id of [...others.keys()]) removeOther(id); }

  // ---------- Eigene Änderungen senden ----------
  // setB wird ersetzt: erst die normale Funktion, dann an den Server senden
  const origSetB = window.setB;
  window.setB = function (x, y, z, v, meta = 0) {
    origSetB(x, y, z, v, meta);
    if (PUBLIC) netSend({ t: 'b', x, y, z, v: v | (meta << 8) });
  };

  // Positionen alle 100 ms senden
  setInterval(() => {
    if (PUBLIC && mode === 'play') netSend({ t: 'p', x: P.x, y: P.y, z: P.z, yaw: P.yaw });
  }, 100);

  // ---------- Menü ----------
  // Button "Öffentliche Welt" ins Hauptmenü einfügen
  const origMain = SC.main;
  SC.main = () => {
    const h = origMain();
    const i = h.lastIndexOf('</div>');
    return h.slice(0, i) + btn('Öffentliche Welt', 'pub') + h.slice(i);
  };
  if (scr === 'main') showScr('main');

  menu.addEventListener('click', e => {
    if (e.target.closest('[data-a="pub"]')) connectPublic();
  });

  // Beim Verlassen (Titelmenü) die Verbindung schließen
  const origToTitle = window.toTitle;
  window.toTitle = function () { closeNet(); origToTitle(); };
})();
