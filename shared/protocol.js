/**
 * Constantes et format de messages partagés entre client et serveur.
 * Toutes les entités réseau sont identifiées par un entier (id).
 */

export const TICK_RATE = 20;              // serveur: 20 snapshots/s
export const SERVER_PORT = 8080;

export const TEAM = { A: 'A', B: 'B', NONE: 'NONE' };

export const GAMEMODES = {
  FFA: 'ffa',
  TDM: 'tdm',
  CTF: 'ctf',
};

export const MATCH_DURATION = 5 * 60 * 1000; // 5 minutes
export const RESPAWN_DELAY = 3000;           // 3 s
export const INVULNERABILITY = 1500;         // 1.5 s après respawn

export const BOT_DIFFICULTIES = {
  easy:    { reaction: 0.65, accuracy: 0.45, aggro: 0.35, speed: 0.75, fireRate: 0.7 },
  normal:  { reaction: 0.4,  accuracy: 0.65, aggro: 0.55, speed: 0.9,  fireRate: 0.9 },
  hard:    { reaction: 0.22, accuracy: 0.8,  aggro: 0.75, speed: 1.0,  fireRate: 1.05 },
  veteran: { reaction: 0.12, accuracy: 0.92, aggro: 0.95, speed: 1.1,  fireRate: 1.15 },
};

/** Messages client -> serveur */
export const C2S = {
  JOIN: 'join',         // { nickname, team, mode }
  READY: 'ready',       // { ready }
  INPUT: 'input',       // { seq, position, rotation, shoot, reload, jump, crouch, sprint }
  START: 'start',       // demande de start (si hôte)
};

/** Messages serveur -> client */
export const S2C = {
  WELCOME: 'welcome',       // { id, players }
  LOBBY_STATE: 'lobby',     // { players, mode, hostId }
  MATCH_START: 'match_start', // { mode, players, spawnPoints, mapSeed, startTime }
  SNAPSHOT: 'snapshot',     // { t, players, projectiles, flags, scores, timer }
  KILL: 'kill',             // { killer, victim, weapon }
  HIT: 'hit',               // { attacker, victim, damage, killed }
  MATCH_END: 'match_end',   // { scores, stats }
  ERROR_MSG: 'error',       // { message }
};
