/**
 * Point d'entrée client : orchestre menus, boucle de jeu, solo vs bots.
 * Le multijoueur est branché via NetworkClient (optionnel, voir client/net/network.js).
 */
import * as THREE from 'three';
import { Renderer } from './engine/renderer.js';
import { buildArena, SPAWN_POINTS, FLAG_POSITIONS } from './engine/map.js';
import { Player } from './game/player.js';
import { BotManager } from './game/bots.js';
import { GameMode } from './game/gamemodes.js';
import { HUD } from './game/hud.js';
import { GAMEMODES, RESPAWN_DELAY } from '../shared/protocol.js';

// ===== DOM shortcuts =====
const $ = (id) => document.getElementById(id);

const menu = $('menu');
const soloMenu = $('solo-menu');
const lobby = $('lobby');
const optionsMenu = $('options-menu');
const endScreen = $('end-screen');
const pauseOverlay = $('pause-overlay');

// ===== État global =====
let renderer, player, botManager, gameMode, hud;
let gameRunning = false;
let paused = false;
let lastTime = 0;
let rafId = 0;
let currentMatchConfig = null;
let collidersRef = null;
let flagsState = null;

// Audio simple (WebAudio) : bruit de tir + hit
let audioCtx = null;
let masterGain = null;
let volume = 0.6;

function initAudio() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  masterGain = audioCtx.createGain();
  masterGain.gain.value = volume;
  masterGain.connect(audioCtx.destination);
}

function playShotSound() {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'square';
  o.frequency.setValueAtTime(180, audioCtx.currentTime);
  o.frequency.exponentialRampToValueAtTime(60, audioCtx.currentTime + 0.08);
  g.gain.setValueAtTime(0.25, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.12);
  o.connect(g); g.connect(masterGain);
  o.start(); o.stop(audioCtx.currentTime + 0.13);
}

function playHitSound() {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(1200, audioCtx.currentTime);
  o.frequency.exponentialRampToValueAtTime(400, audioCtx.currentTime + 0.05);
  g.gain.setValueAtTime(0.15, audioCtx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.06);
  o.connect(g); g.connect(masterGain);
  o.start(); o.stop(audioCtx.currentTime + 0.07);
}

// ===== Navigation menus =====
function showOnly(el) {
  for (const o of [menu, soloMenu, lobby, optionsMenu, endScreen, pauseOverlay]) {
    o.classList.add('hidden');
  }
  if (el) el.classList.remove('hidden');
}

$('btn-solo').addEventListener('click', () => showOnly(soloMenu));
$('btn-multi').addEventListener('click', () => showOnly(lobby));
$('btn-options').addEventListener('click', () => showOnly(optionsMenu));
$('btn-quit').addEventListener('click', () => {
  // Dans un navigateur on ne peut pas forcer la fermeture si ce n'est pas un onglet script-opened
  window.close();
  document.body.innerHTML = '<h1 style="color:#fff;text-align:center;margin-top:30vh;">Merci d\'avoir joué</h1>';
});
$('btn-solo-back').addEventListener('click', () => showOnly(menu));
$('btn-lobby-back').addEventListener('click', () => showOnly(menu));
$('btn-opt-back').addEventListener('click', () => showOnly(menu));

$('opt-sens').addEventListener('input', (e) => {
  const v = parseFloat(e.target.value);
  if (player) player.setSensitivity(v);
});
$('opt-vol').addEventListener('input', (e) => {
  volume = parseFloat(e.target.value);
  if (masterGain) masterGain.gain.value = volume;
});

// ===== Démarrage d'une partie solo =====
$('btn-solo-start').addEventListener('click', () => {
  const difficulty = $('bot-difficulty').value;
  const botCount = Math.min(6, Math.max(1, parseInt($('bot-count').value, 10) || 5));
  const mode = $('solo-mode').value;
  startSoloMatch({ difficulty, botCount, mode });
});

function startSoloMatch(cfg) {
  currentMatchConfig = cfg;
  initAudio();
  showOnly(null);
  hud = new HUD();
  hud.show();

  // Renderer + carte
  const root = $('game-root');
  renderer = new Renderer(root);
  const { colliders, meshes, ground } = buildArena(renderer.scene);
  collidersRef = colliders;

  // Joueur
  player = new Player(renderer, colliders, {
    onShoot: (origin, dir, weapon) => handlePlayerShoot(origin, dir, weapon),
    onHit: (target, dmg) => handlePlayerHit(target, dmg),
    onDamaged: (amount) => { hud.flashDamage(); },
    onDeath: (attackerId) => handlePlayerDeath(attackerId),
    onReloadStart: () => {},
    onReloadEnd: () => {},
  });

  // Spawn du joueur
  const teamA = cfg.mode === GAMEMODES.FFA ? 'NONE' : 'A';
  player.team = teamA;
  player.spawnAt(SPAWN_POINTS.A[0].clone(), teamA);

  // Bots
  botManager = new BotManager(renderer.scene, colliders);
  botManager.onBotShoot = (bot, origin, dir, weapon) => handleBotShoot(bot, origin, dir, weapon);

  const teams = cfg.mode === GAMEMODES.FFA ? ['NONE'] : ['A', 'B'];
  botManager.spawn(cfg.botCount, cfg.difficulty, teams, SPAWN_POINTS);

  // Flags (CTF)
  flagsState = null;
  if (cfg.mode === GAMEMODES.CTF) {
    flagsState = createFlags(renderer.scene);
  }

  // Mode de jeu
  gameMode = new GameMode(cfg.mode, player, botManager, flagsState);
  if (cfg.mode === GAMEMODES.FFA) gameMode.scoreLimit = 15; // plus court en FFA

  // Killfeed callback pour bots
  for (const b of botManager.getAll()) {
    // (les bots sont déjà prêts, le killfeed est géré par handleKill)
  }

  // Pointer lock au clic
  renderer.webgl.domElement.addEventListener('click', () => {
    if (gameRunning) player.requestPointerLock();
  });

  // Escape => pause
  document.addEventListener('keydown', onEsc);

  gameRunning = true;
  paused = false;
  lastTime = performance.now();
  rafId = requestAnimationFrame(gameLoop);
}

function onEsc(e) {
  if (e.code !== 'Escape' || !gameRunning) return;
  paused = !paused;
  if (paused) {
    document.exitPointerLock();
    showOnly(pauseOverlay);
  } else {
    showOnly(null);
    player.requestPointerLock();
  }
}

$('btn-resume').addEventListener('click', () => {
  paused = false;
  showOnly(null);
  player.requestPointerLock();
});

$('btn-quit-game').addEventListener('click', () => {
  stopGame();
  showOnly(menu);
});

// ===== Flags CTF =====
function createFlags(scene) {
  const flags = {};
  for (const team of ['A', 'B']) {
    const pos = FLAG_POSITIONS[team];
    const mesh = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 3, 8),
      new THREE.MeshStandardMaterial({ color: 0xcccccc })
    );
    pole.position.y = 1.5;
    const cloth = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 1.0, 1.2),
      new THREE.MeshStandardMaterial({ color: team === 'A' ? 0x4da6ff : 0xff6b6b })
    );
    cloth.position.set(0, 2.4, 0.6);
    mesh.add(pole, cloth);
    mesh.position.copy(pos);
    scene.add(mesh);

    flags[team] = {
      team,
      position: pos.clone(),
      mesh,
      carriedBy: null,
      homePosition: pos.clone(),
    };
  }
  return flags;
}

// ===== Boucle de jeu =====
function gameLoop(now) {
  if (!gameRunning) return;
  rafId = requestAnimationFrame(gameLoop);
  if (paused) return;

  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  // Player
  player.update(dt, now);

  // Bots
  const targets = [player, ...botManager.getAll()];
  botManager.update(dt, now, {
    targets,
    spawnPoints: SPAWN_POINTS,
  });

  // Respawn joueur
  if (!player.alive && now >= (player._respawnAt ?? 0)) {
    // respawn
    const points = SPAWN_POINTS[player.team] ?? SPAWN_POINTS.A;
    const sp = points[Math.floor(Math.random() * points.length)].clone();
    sp.x += (Math.random() - 0.5) * 2;
    sp.z += (Math.random() - 0.5) * 2;
    player.spawnAt(sp, player.team);
  }

  // Flags CTF : pickup / drop / capture
  if (gameMode.mode === GAMEMODES.CTF) updateFlagsCTF(now);

  // Mode
  gameMode.update();
  if (gameMode.finished) {
    endMatch();
    return;
  }

  // HUD
  hud.update(dt, player, gameMode, [player, ...botManager.getAll()]);

  renderer.render();
}

function stopGame() {
  gameRunning = false;
  cancelAnimationFrame(rafId);
  document.removeEventListener('keydown', onEsc);
  if (hud) hud.hide();
  if (botManager) botManager.clear();
  if (renderer) renderer.dispose();
  renderer = null;
  player = null;
  botManager = null;
  gameMode = null;
  document.exitPointerLock();
}

// ===== Combat : tir joueur =====
function handlePlayerShoot(origin, dir, weapon) {
  playShotSound();

  // Rayon contre bots
  const maxDist = 120;
  let closest = null;
  let closestDist = maxDist;

  for (const bot of botManager.getAll()) {
    if (!bot.alive) continue;
    const hit = rayBoxIntersect(origin, dir, botHeadBox(bot), botBodyBox(bot));
    if (hit && hit.distance < closestDist) {
      closest = { entity: bot, distance: hit.distance, isHead: hit.isHead };
      closestDist = hit.distance;
    }
  }

  // Rayon contre map (pour bloquer)
  const wallHit = raycastColliders(origin, dir, collidersRef, closestDist);
  if (wallHit < closestDist) {
    return; // mur plus proche
  }

  if (closest) {
    const { entity, isHead } = closest;
    let dmg = weapon.damage * (isHead ? weapon.headshotMult : 1);
    const killed = entity.takeDamage(dmg, player.id);
    hud.showHitmarker();
    playHitSound();
    if (killed) {
      handleKill(player, entity, weapon.name);
      entity.respawnAt = performance.now() + RESPAWN_DELAY;
    }
  }
}

// ===== Combat : tir bot =====
function handleBotShoot(bot, origin, dir, weapon) {
  // Son (volume atténué non implémenté : simple)
  playShotSound();

  const maxDist = 120;
  let closestDist = maxDist;
  let hitPlayer = false;

  // Test joueur
  if (player.alive) {
    const hit = rayBoxIntersect(origin, dir, playerHeadBox(player), playerBodyBox(player));
    if (hit && hit.distance < closestDist) {
      hitPlayer = true;
      closestDist = hit.distance;
      const dmg = weapon.damage * (hit.isHead ? weapon.headshotMult : 1) * 0.8;
      // Dégâts infligés localement
      const killed = player.takeDamage(dmg, bot.id);
      if (killed) {
        bot.kills++;
        handleKill(bot, player, weapon.name);
        player._respawnAt = performance.now() + RESPAWN_DELAY;
      }
    }
  }

  // Test autres bots (tirs amis désactivés en TDM/CTF)
  if (gameMode.mode === GAMEMODES.FFA) {
    for (const other of botManager.getAll()) {
      if (other === bot || !other.alive) continue;
      const hit = rayBoxIntersect(origin, dir, botHeadBox(other), botBodyBox(other));
      if (hit && hit.distance < closestDist) {
        closestDist = hit.distance;
        hitPlayer = false;
        const dmg = weapon.damage * (hit.isHead ? weapon.headshotMult : 1);
        const killed = other.takeDamage(dmg, bot.id);
        if (killed) {
          bot.kills++;
          handleKill(bot, other, weapon.name);
          other.respawnAt = performance.now() + RESPAWN_DELAY;
        }
      }
    }
  }

  // Mur bloque
  const wallDist = raycastColliders(origin, dir, collidersRef, closestDist);
  if (wallDist < closestDist) {
    // rien : le mur a bloqué
  }
}

function handleKill(killer, victim, weaponName) {
  gameMode.addKill(killer, victim, weaponName);
  if (gameMode.finished) endMatch();
}

function handlePlayerDeath(attackerId) {
  // rien : géré dans handleBotShoot
}

// ===== Helpers raycast =====
function botHeadBox(bot) {
  return {
    min: new THREE.Vector3(bot.position.x - 0.25, bot.position.y + 1.5, bot.position.z - 0.25),
    max: new THREE.Vector3(bot.position.x + 0.25, bot.position.y + 1.95, bot.position.z + 0.25),
  };
}
function botBodyBox(bot) {
  return {
    min: new THREE.Vector3(bot.position.x - 0.4, bot.position.y, bot.position.z - 0.3),
    max: new THREE.Vector3(bot.position.x + 0.4, bot.position.y + 1.5, bot.position.z + 0.3),
  };
}
function playerHeadBox(p) {
  return {
    min: new THREE.Vector3(p.position.x - 0.2, p.position.y + 1.5, p.position.z - 0.2),
    max: new THREE.Vector3(p.position.x + 0.2, p.position.y + 1.85, p.position.z + 0.2),
  };
}
function playerBodyBox(p) {
  return {
    min: new THREE.Vector3(p.position.x - 0.35, p.position.y, p.position.z - 0.25),
    max: new THREE.Vector3(p.position.x + 0.35, p.position.y + 1.5, p.position.z + 0.25),
  };
}

/** Intersection rayon / boîte AABB. Retourne { distance, isHead } ou null. */
function rayBoxIntersect(origin, dir, headBox, bodyBox) {
  // Test tête
  const h = rayAABB(origin, dir, headBox);
  const b = rayAABB(origin, dir, bodyBox);
  if (h !== null && (b === null || h < b)) return { distance: h, isHead: true };
  if (b !== null) return { distance: b, isHead: false };
  return null;
}

function rayAABB(origin, dir, box) {
  let tmin = -Infinity;
  let tmax = Infinity;

  for (const axis of ['x', 'y', 'z']) {
    const o = origin[axis];
    const d = dir[axis];
    const bmin = box.min[axis];
    const bmax = box.max[axis];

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

/** Distance du premier mur touché sur le rayon, ou maxDist. */
function raycastColliders(origin, dir, colliders, maxDist) {
  let best = maxDist;
  for (const c of colliders) {
    const t = rayAABB(origin, dir, c);
    if (t !== null && t >= 0 && t < best) best = t;
  }
  return best;
}

// ===== CTF =====
function updateFlagsCTF(now) {
  for (const team of ['A', 'B']) {
    const flag = flagsState[team];

    if (flag.carriedBy) {
      // Suit le porteur
      flag.mesh.position.copy(flag.carriedBy.position);
      // Le porteur meurt-il ?
      if (!flag.carriedBy.alive) {
        flag.carriedBy = null;
        flag.position.copy(flag.mesh.position);
      } else {
        // Capture : porteur arrive à la base ennemie (au drapeau opposé)
        const enemyTeam = team === 'A' ? 'B' : 'A';
        const enemyFlag = flagsState[enemyTeam];
        const dist = flag.carriedBy.position.distanceTo(enemyFlag.homePosition);
        if (dist < 3) {
          gameMode.tickScoreForFlag(flag.carriedBy.team);
          // reset flags
          flag.mesh.position.copy(flag.homePosition);
          flag.position.copy(flag.homePosition);
          flag.carriedBy = null;
          enemyFlag.mesh.position.copy(enemyFlag.homePosition);
          enemyFlag.position.copy(enemyFlag.homePosition);
          if (gameMode.finished) endMatch();
        }
      }
    } else {
      // Position au sol = position actuelle
      flag.position.copy(flag.mesh.position);

      // Pickup par joueur ou bot
      const candidates = [player, ...botManager.getAll()];
      for (const c of candidates) {
        if (!c.alive) continue;
        if (flag.team === c.team) {
          // Un allié peut prendre son propre drapeau seulement pour le ramener ? simplifié : non
          continue;
        }
        const d = c.position.distanceTo(flag.position);
        if (d < 1.6) {
          flag.carriedBy = c;
          break;
        }
      }
    }
  }
}

// ===== Fin de partie =====
function endMatch() {
  gameRunning = false;
  cancelAnimationFrame(rafId);
  document.exitPointerLock();

  hud.hide();
  document.removeEventListener('keydown', onEsc);

  const scores = gameMode.getScores();
  let winnerText = '';
  if (gameMode.mode === GAMEMODES.FFA) {
    winnerText = `Score du joueur : ${player.kills}`;
  } else {
    if (scores.A > scores.B) winnerText = 'Victoire de l\'équipe Alpha !';
    else if (scores.B > scores.A) winnerText = 'Victoire de l\'équipe Bravo !';
    else winnerText = 'Match nul !';
  }

  $('end-title').textContent = winnerText;
  const stats = $('end-stats');
  stats.innerHTML = '';

  const rows = [
    ['Score Alpha', scores.A],
    ['Score Bravo', scores.B],
    ['Vos éliminations', player.kills],
    ['Vos morts', player.deaths],
    ['K/D', (player.kills / Math.max(1, player.deaths)).toFixed(2)],
  ];
  for (const [label, value] of rows) {
    const div = document.createElement('div');
    div.className = 'row';
    div.innerHTML = `<span>${label}</span><span>${value}</span>`;
    stats.appendChild(div);
  }
  // Stats des bots
  for (const b of botManager.getAll()) {
    const div = document.createElement('div');
    div.className = 'row';
    div.innerHTML = `<span>${b.nickname}</span><span>${b.kills} / ${b.deaths}</span>`;
    stats.appendChild(div);
  }

  showOnly(endScreen);
}

$('btn-end-menu').addEventListener('click', () => {
  stopGame();
  showOnly(menu);
});

// ===== Multijoueur (lien vers network.js, non démarré ici) =====
$('btn-connect').addEventListener('click', async () => {
  const { NetworkClient } = await import('./net/network.js');
  const nickname = $('lobby-nick').value.trim() || 'Player';
  const team = $('lobby-team').value;
  const mode = $('lobby-mode').value;
  const status = $('lobby-status');
  status.textContent = 'Connexion…';

  const client = new NetworkClient({
    onWelcome: (data) => {
      status.textContent = `Connecté (id ${data.id})`;
    },
    onLobby: (data) => {
      const ul = $('lobby-players');
      ul.innerHTML = '';
      for (const p of data.players) {
        const li = document.createElement('li');
        li.className = `team-${p.team} ${p.ready ? 'ready' : ''}`;
        li.textContent = `${p.nickname} [${p.team}] ${p.ready ? '✔' : '…'}`;
        ul.appendChild(li);
      }
      $('btn-ready').disabled = false;
    },
    onError: (msg) => { status.textContent = `Erreur: ${msg}`; },
    onDisconnect: () => { status.textContent = 'Déconnecté'; },
    onMatchStart: (data) => {
      // Démarrage du match réseau : on réutilise la même boucle de jeu
      // avec les snapshots serveur en lieu et place des bots locaux.
      startNetworkMatch(data, client);
    },
  });

  client.connect(nickname, team, mode);

  $('btn-ready').onclick = () => client.setReady(true);
});

function startNetworkMatch(data, client) {
  // Version simplifiée : on lance la scène + HUD, les entités distantes
  // sont mises à jour à partir des snapshots. Le serveur reste autoritaire.
  // Pour garder ce fichier concis, on délègue à network.js le soin
  // d'instancier les meshes distants et d'appeler les callbacks.
  client.attachToRenderer(renderer);
  // Ici on réutiliserait la boucle de jeu avec client.applySnapshot()
  // (implémentation fonctionnelle détaillée dans network.js)
  alert('Le mode réseau nécessite le serveur Node.js (voir README). Lancez server/server.js puis connectez-vous.');
}

// Empêche le clic droit d'ouvrir le menu contextuel en jeu
document.addEventListener('contextmenu', (e) => {
  if (gameRunning) e.preventDefault();
});
