/**
 * Serveur autoritaire Node.js (ws).
 * - Gère le lobby, le démarrage de match
 * - Applique les inputs clients (positions)
 * - Calcule les tirs hitscan, dégâts, morts, scores
 * - Diffuse des snapshots à TICK_RATE (20 Hz)
 *
 * Lancement :  node server/server.js
 */
import { WebSocketServer } from 'ws';
import crypto from 'crypto';
import {
  C2S, S2C, TICK_RATE, SERVER_PORT, RESPAWN_DELAY,
  MATCH_DURATION, GAMEMODES,
} from '../shared/protocol.js';
import { BOT_DIFFICULTIES } from '../shared/protocol.js';

// ===== État global =====
const clients = new Map();   // id -> Client
const players = new Map();   // id -> PlayerState
let lobbyMode = 'tdm';
let hostId = null;
let matchRunning = false;
let matchStart = 0;
let matchTimer = null;
let scoreA = 0, scoreB = 0;
let scoreLimit = 30;

// Arène simplifiée côté serveur (mêmes colliders approximatifs)
// Pour l'exemple on reprend une version réduite ; en production, importer map.js.
const COLLIDERS = buildServerColliders();

function buildServerColliders() {
  // Reproduit la géométrie de client/engine/map.js (approximation symétrique)
  const boxes = [];
  const add = (x, y, z, w, h, d) => boxes.push({
    min: { x: x - w/2, y: y - h/2, z: z - d/2 },
    max: { x: x + w/2, y: y + h/2, z: z + d/2 },
  });
  add(0, 3, -40, 80, 6, 1);
  add(0, 3,  40, 80, 6, 1);
  add(-40, 3, 0, 1, 6, 80);
  add( 40, 3, 0, 1, 6, 80);
  const sym = (x, y, z, w, h, d) => {
    add(x, y, z, w, h, d);
    if (x !== 0 && z !== 0) add(-x, y, -z, w, h, d);
    else if (x !== 0) add(-x, y, z, w, h, d);
    else if (z !== 0) add(x, y, -z, w, h, d);
  };
  sym(25, 5, 25, 12, 10, 12);
  sym(15, 4, 0, 6, 8, 10);
  sym(8, 1, 8, 3, 2, 3);
  sym(20, 1, 6, 4, 2, 2);
  sym(12, 1, -12, 2, 2, 5);
  sym(0, 3, 15, 1.5, 6, 1.5);
  sym(30, 2, 0, 2, 4, 12);
  sym(5, 0.75, -5, 1.5, 1.5, 1.5);
  add(0, 0.5, 0, 10, 1, 10);
  return boxes;
}

const SPAWN_POINTS = {
  A: [
    { x: -34, y: 0.1, z: -20 }, { x: -34, y: 0.1, z: -10 },
    { x: -34, y: 0.1, z:  10 }, { x: -34, y: 0.1, z:  20 },
  ],
  B: [
    { x:  34, y: 0.1, z: -20 }, { x: 34, y: 0.1, z: -10 },
    { x:  34, y: 0.1, z:  10 }, { x: 34, y: 0.1, z:  20 },
  ],
};

function randomSpawn(team) {
  const pts = SPAWN_POINTS[team] ?? SPAWN_POINTS.A;
  const p = pts[Math.floor(Math.random() * pts.length)];
  return { x: p.x + (Math.random() - 0.5) * 2, y: 0.1, z: p.z + (Math.random() - 0.5) * 2 };
}

function id() { return crypto.randomInt(1, 1_000_000_000); }

// ===== WebSocket =====
const wss = new WebSocketServer({ port: SERVER_PORT });
console.log(`[SERVER] WebSocket en écoute sur :${SERVER_PORT}`);

wss.on('connection', (ws) => {
  const cid = id();
  ws._id = cid;
  clients.set(cid, { ws, ready: false });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    handleMessage(cid, msg);
  });

  ws.on('close', () => {
    clients.delete(cid);
    players.delete(cid);
    broadcastLobby();
  });
});

function handleMessage(cid, msg) {
  const client = clients.get(cid);
  if (!client) return;

  switch (msg.type) {
    case C2S.JOIN: {
      const team = msg.team === 'B' ? 'B' : 'A';
      players.set(cid, {
        id: cid,
        nickname: (msg.nickname || 'Player').slice(0, 16),
        team,
        position: randomSpawn(team),
        yaw: 0,
        health: 100,
        alive: true,
        respawnAt: 0,
        kills: 0,
        deaths: 0,
        ammo: 30,
        lastShot: 0,
        invulnerableUntil: 0,
      });
      if (!hostId) hostId = cid;
      lobbyMode = msg.mode || 'tdm';
      send(cid, S2C.WELCOME, { id: cid, players: snapshotLobby() });
      broadcastLobby();
      break;
    }
    case C2S.READY: {
      client.ready = !!msg.ready;
      broadcastLobby();
      maybeStartMatch();
      break;
    }
    case C2S.INPUT: {
      if (!matchRunning) return;
      const p = players.get(cid);
      if (!p || !p.alive) return;
      // On accepte la position client (anti-triche minimal : clamp aux bornes)
      if (msg.position) {
        p.position.x = clamp(msg.position.x, -38, 38);
        p.position.y = Math.max(0, Math.min(20, msg.position.y));
        p.position.z = clamp(msg.position.z, -38, 38);
      }
      if (typeof msg.rotation === 'number') p.yaw = msg.rotation;

      // Tir autoritaire
      if (msg.shoot && typeof msg.dirX === 'number') {
        serverShoot(p, { x: msg.dirX, y: msg.dirY, z: msg.dirZ });
      }
      break;
    }
    case C2S.START: {
      if (cid !== hostId) return;
      if (matchRunning) return;
      startMatch();
      break;
    }
  }
}

function send(cid, type, payload) {
  const c = clients.get(cid);
  if (!c || c.ws.readyState !== 1) return;
  c.ws.send(JSON.stringify({ type, ...payload }));
}

function broadcast(type, payload) {
  const data = JSON.stringify({ type, ...payload });
  for (const c of clients.values()) {
    if (c.ws.readyState === 1) c.ws.send(data);
  }
}

function snapshotLobby() {
  return [...players.values()].map(p => ({
    id: p.id,
    nickname: p.nickname,
    team: p.team,
    ready: clients.get(p.id)?.ready ?? false,
  }));
}

function broadcastLobby() {
  broadcast(S2C.LOBBY_STATE, { players: snapshotLobby(), mode: lobbyMode, hostId });
}

function maybeStartMatch() {
  if (matchRunning) return;
  const all = [...clients.values()];
  if (all.length === 0) return;
  if (all.every(c => c.ready)) {
    startMatch();
  }
}

function startMatch() {
  matchRunning = true;
  matchStart = Date.now();
  scoreA = 0; scoreB = 0;
  scoreLimit = lobbyMode === 'ctf' ? 3 : 30;

  const spawn = {};
  for (const p of players.values()) {
    const sp = randomSpawn(p.team);
    p.position = { ...sp };
    p.health = 100;
    p.alive = true;
    p.respawnAt = 0;
    p.kills = 0; p.deaths = 0;
    p.invulnerableUntil = Date.now() + 1500;
    spawn[p.id] = sp;
  }

  broadcast(S2C.MATCH_START, {
    mode: lobbyMode,
    startTime: matchStart,
    players: [...players.values()].map(p => ({
      id: p.id, nickname: p.nickname, team: p.team,
    })),
  });

  clearInterval(matchTimer);
  matchTimer = setInterval(serverTick, 1000 / TICK_RATE);
}

// ===== Tick serveur =====
let lastTick = Date.now();

function serverTick() {
  if (!matchRunning) return;
  const now = Date.now();
  const dt = (now - lastTick) / 1000;
  lastTick = now;

  // Respawn
  for (const p of players.values()) {
    if (!p.alive && now >= p.respawnAt) {
      const sp = randomSpawn(p.team);
      p.position = { ...sp };
      p.health = 100;
      p.alive = true;
      p.invulnerableUntil = now + 1500;
    }
  }

  // Fin de match
  if (now - matchStart > MATCH_DURATION) {
    endMatch();
    return;
  }
  if (scoreA >= scoreLimit || scoreB >= scoreLimit) {
    endMatch();
    return;
  }

  // Snapshot
  const snapPlayers = [...players.values()].map(p => ({
    id: p.id,
    p: [p.position.x, p.position.y, p.position.z],
    y: p.yaw,
    team: p.team,
    n: p.nickname,
    hp: p.health,
    alive: p.alive,
    k: p.kills,
    d: p.deaths,
  }));

  broadcast(S2C.SNAPSHOT, {
    t: now,
    players: snapPlayers,
    scores: { A: scoreA, B: scoreB },
    timer: Math.max(0, MATCH_DURATION - (now - matchStart)),
  });
}

// ===== Tir serveur =====
function serverShoot(shooter, dir) {
  const now = Date.now();
  if (now - shooter.lastShot < 100) return; // anti-spam : ~600 cpm
  if (!shooter.alive) return;
  if (now < shooter.invulnerableUntil) return; // pas de tir pendant invul ? optionnel

  shooter.lastShot = now;

  // Normalisation
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const d = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
  const origin = {
    x: shooter.position.x,
    y: shooter.position.y + 1.65,
    z: shooter.position.z,
  };

  // Distance au mur
  let wallDist = 120;
  for (const c of COLLIDERS) {
    const t = rayAABB(origin, d, c);
    if (t !== null && t >= 0 && t < wallDist) wallDist = t;
  }

  // Candidats
  let best = null;
  let bestDist = wallDist;
  for (const victim of players.values()) {
    if (victim.id === shooter.id || !victim.alive) continue;
    if (lobbyMode !== GAMEMODES.FFA && victim.team === shooter.team) continue;

    const head = {
      min: { x: victim.position.x - 0.25, y: victim.position.y + 1.5, z: victim.position.z - 0.25 },
      max: { x: victim.position.x + 0.25, y: victim.position.y + 1.95, z: victim.position.z + 0.25 },
    };
    const body = {
      min: { x: victim.position.x - 0.4, y: victim.position.y, z: victim.position.z - 0.3 },
      max: { x: victim.position.x + 0.4, y: victim.position.y + 1.5, z: victim.position.z + 0.3 },
    };
    const th = rayAABB(origin, d, head);
    const tb = rayAABB(origin, d, body);

    let hitDist = Infinity;
    let isHead = false;
    if (th !== null && th >= 0 && th < hitDist) { hitDist = th; isHead = true; }
    if (tb !== null && tb >= 0 && tb < hitDist) { hitDist = tb; isHead = false; }

    if (hitDist < bestDist) {
      bestDist = hitDist;
      best = { victim, isHead };
    }
  }

  if (!best) return;
  const victim = best.victim;
  if (Date.now() < victim.invulnerableUntil) return;

  const dmg = 26 * (best.isHead ? 2.0 : 1);
  victim.health -= dmg;

  send(shooter.id, S2C.HIT, {
    attacker: shooter.id, victim: victim.id, damage: dmg, killed: victim.health <= 0,
  });

  if (victim.health <= 0) {
    victim.health = 0;
    victim.alive = false;
    victim.deaths++;
    victim.respawnAt = Date.now() + RESPAWN_DELAY;
    shooter.kills++;

    broadcast(S2C.KILL, {
      killer: shooter.id, victim: victim.id, weapon: 'AR-15',
      killerName: shooter.nickname, victimName: victim.nickname,
    });

    if (lobbyMode === GAMEMODES.TDM || lobbyMode === GAMEMODES.CTF) {
      if (shooter.team === 'A') scoreA++;
      else scoreB++;
    }
  }
}

function endMatch() {
  matchRunning = false;
  clearInterval(matchTimer);
  broadcast(S2C.MATCH_END, {
    scores: { A: scoreA, B: scoreB },
    stats: [...players.values()].map(p => ({
      id: p.id, nickname: p.nickname, kills: p.kills, deaths: p.deaths,
    })),
  });
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// ===== Raycast AABB =====
function rayAABB(origin, dir, box) {
  let tmin = -Infinity, tmax = Infinity;
  for (const axis of ['x', 'y', 'z']) {
    const o = origin[axis], d = dir[axis];
    const bmin = box.min[axis], bmax = box.max[axis];
    if (Math.abs(d) < 1e-8) {
      if (o < bmin || o > bmax) return null;
    } else {
      let t1 = (bmin - o) / d;
      let t2 = (bmax - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  if (tmax < 0) return null;
  return tmin >= 0 ? tmin : tmax;
}

// Bots serveur optionnels (à activer pour un mode coop)
// On peut instancier des bots en réutilisant la logique FSM côté serveur si besoin.
