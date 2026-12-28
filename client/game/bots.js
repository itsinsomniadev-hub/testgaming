/**
 * IA des bots en solo.
 * FSM : IDLE → PATROL → CHASE → ATTACK → COVER → RELOAD
 * Détection : ligne de vue + portée.
 * Difficulté configurable via BOT_DIFFICULTIES.
 */
import * as THREE from 'three';
import { BOT_DIFFICULTIES } from '../../shared/protocol.js';
import { WEAPONS } from './weapons.js';

const STATE = {
  IDLE: 'idle',
  PATROL: 'patrol',
  CHASE: 'chase',
  ATTACK: 'attack',
  COVER: 'cover',
  RELOAD: 'reload',
};

const BOT_HEALTH_MAX = 100;

export class Bot {
  constructor(scene, colliders, config) {
    this.scene = scene;
    this.colliders = colliders;
    this.id = config.id;
    this.nickname = config.nickname;
    this.team = config.team;
    this.difficulty = BOT_DIFFICULTIES[config.difficulty] ?? BOT_DIFFICULTIES.normal;

    this.position = new THREE.Vector3().copy(config.spawn);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.state = STATE.IDLE;
    this.stateTimer = 0;

    this.health = BOT_HEALTH_MAX;
    this.alive = true;
    this.respawnAt = 0;

    this.weapon = WEAPONS.rifle;
    this.ammoInMag = this.weapon.magazine;
    this.ammoReserve = this.weapon.reserveMax;
    this.reloading = false;
    this.reloadEndTime = 0;
    this.lastShotTime = 0;

    this.target = null;          // référence au joueur ou bot détecté
    this.lastSeenPos = new THREE.Vector3();
    this.lastSeenTime = 0;
    this.nextFireTime = 0;
    this.nextThink = 0;

    this.patrolTarget = this._pickPatrolPoint();
    this.coverTarget = null;
    this.kills = 0;
    this.deaths = 0;

    this._buildMesh();
  }

  _buildMesh() {
    const g = new THREE.Group();
    // Corps
    const bodyMat = new THREE.MeshStandardMaterial({
      color: this.team === 'A' ? 0x4da6ff : 0xff6b6b,
      roughness: 0.7,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.4), bodyMat);
    body.position.y = 0.9;
    body.castShadow = true;

    const headMat = new THREE.MeshStandardMaterial({ color: 0xe0c0a0 });
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.35), headMat);
    head.position.y = 1.7;
    head.castShadow = true;

    const gun = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x111 })
    );
    gun.position.set(0.35, 1.15, -0.35);

    g.add(body, head, gun);
    this.mesh = g;
    this.scene.add(g);
    this.mesh.position.copy(this.position);
  }

  get headPosition() {
    return new THREE.Vector3(this.position.x, this.position.y + 1.7, this.position.z);
  }

  get eyePosition() {
    return new THREE.Vector3(this.position.x, this.position.y + 1.65, this.position.z);
  }

  _pickPatrolPoint() {
    // Point aléatoire dans les limites de l'arène
    return new THREE.Vector3(
      (Math.random() - 0.5) * 60,
      0.1,
      (Math.random() - 0.5) * 60
    );
  }

  respawn(spawnPoint) {
    this.position.copy(spawnPoint);
    this.health = BOT_HEALTH_MAX;
    this.alive = true;
    this.state = STATE.PATROL;
    this.ammoInMag = this.weapon.magazine;
    this.ammoReserve = this.weapon.reserveMax;
    this.reloading = false;
    this.target = null;
    this.mesh.visible = true;
  }

  /** Vérifie ligne de vue via raycast sur colliders AABB (approximation : plusieurs rayons) */
  _hasLineOfSight(from, to) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const dist = dir.length();
    if (dist > 45) return false;
    dir.normalize();

    // On échantillonne des points sur le segment et on vérifie s'ils sont dans un collider
    const steps = Math.ceil(dist);
    for (let i = 2; i < steps - 1; i++) {
      const p = from.clone().addScaledVector(dir, i);
      for (const c of this.colliders) {
        if (p.x > c.min.x && p.x < c.max.x &&
            p.y > c.min.y && p.y < c.max.y &&
            p.z > c.min.z && p.z < c.max.z) {
          return false;
        }
      }
    }
    return true;
  }

  update(dt, now, candidates) {
    if (!this.alive) {
      if (now >= this.respawnAt) {
        this._pendingRespawn = true;
      }
      return;
    }

    this._think(now, candidates);
    this._move(dt, now);
    this._updateVisual();
  }

  _think(now, candidates) {
    if (now < this.nextThink) return;
    this.nextThink = now + 200; // réflexion toutes les 200 ms

    // 1. Détection
    let best = null;
    let bestDist = Infinity;
    const eye = this.eyePosition;

    for (const c of candidates) {
      if (!c.alive) continue;
      if (c.team === this.team && c.team !== 'NONE') continue; // pas d'ennemis en TDM/CTF
      const targetPos = c.headPosition ?? c.eyePosition ?? c.position;
      const d = eye.distanceTo(targetPos);
      if (d < bestDist && this._hasLineOfSight(eye, targetPos)) {
        best = c;
        bestDist = d;
      }
    }

    if (best) {
      this.target = best;
      this.lastSeenPos.copy(best.position);
      this.lastSeenTime = now;

      if (this.health < 35 && Math.random() < 0.3 + this.difficulty.aggro * 0.2) {
        this._enterCover();
      } else {
        this.state = STATE.ATTACK;
      }
    } else {
      // Pas d'ennemi : if on a vu récemment → chase
      if (this.target && now - this.lastSeenTime < 4000) {
        this.state = STATE.CHASE;
      } else if (this.state !== STATE.PATROL && this.state !== STATE.IDLE) {
        this.state = STATE.PATROL;
        this.patrolTarget = this._pickPatrolPoint();
      }
    }

    // 2. Rechargement
    if (!this.reloading && this.ammoInMag <= 0) {
      this._startReload(now);
    }
  }

  _enterCover() {
    // Couverture : point à l'opposé de la cible
    if (this.target) {
      const dir = new THREE.Vector3()
        .subVectors(this.position, this.target.position)
        .setY(0)
        .normalize();
      this.coverTarget = this.position.clone().addScaledVector(dir, 6);
      this.coverTarget.y = 0.1;
    } else {
      this.coverTarget = this._pickPatrolPoint();
    }
    this.state = STATE.COVER;
  }

  _startReload(now) {
    if (this.ammoReserve <= 0) {
      // Pas de munitions : on recharge magiquement pour éviter blocage
      this.ammoReserve = this.weapon.reserveMax;
    }
    this.reloading = true;
    this.reloadEndTime = now + this.weapon.reloadTime * 1000;
    this.state = STATE.RELOAD;
  }

  _move(dt, now) {
    if (this.reloading && now >= this.reloadEndTime) {
      this.reloading = false;
      const need = this.weapon.magazine - this.ammoInMag;
      const take = Math.min(need, this.ammoReserve);
      this.ammoInMag += take;
      this.ammoReserve -= take;
      this.state = this.target ? STATE.ATTACK : STATE.PATROL;
    }

    let goal = null;
    let speedMult = 1;

    switch (this.state) {
      case STATE.PATROL:
        goal = this.patrolTarget;
        speedMult = 0.6;
        if (this.position.distanceTo(this.patrolTarget) < 1.5) {
          this.patrolTarget = this._pickPatrolPoint();
        }
        break;
      case STATE.CHASE:
        goal = this.lastSeenPos;
        speedMult = 1.0;
        if (this.position.distanceTo(this.lastSeenPos) < 2) {
          this.state = STATE.PATROL;
          this.patrolTarget = this._pickPatrolPoint();
        }
        break;
      case STATE.ATTACK:
        if (this.target) {
          const d = this.position.distanceTo(this.target.position);
          // Se rapproche si trop loin, sinon tourne sur place
          if (d > 14) goal = this.target.position;
          else if (d < 6) {
            // recul léger
            const away = new THREE.Vector3()
              .subVectors(this.position, this.target.position)
              .setY(0).normalize();
            goal = this.position.clone().addScaledVector(away, 3);
          }
          this._aimAt(this.target, dt);
          this._tryShoot(now);
        }
        speedMult = 0.8;
        break;
      case STATE.COVER:
        goal = this.coverTarget;
        speedMult = 1.3;
        if (goal && this.position.distanceTo(goal) < 1) {
          this.state = STATE.ATTACK;
        }
        if (now - this.lastSeenTime > 5000) {
          this.state = STATE.PATROL;
          this.patrolTarget = this._pickPatrolPoint();
        }
        break;
      case STATE.RELOAD:
        // Recul en rechargeant
        speedMult = 0.7;
        break;
      default:
        break;
    }

    if (goal) {
      const dir = new THREE.Vector3().subVectors(goal, this.position).setY(0);
      const dist = dir.length();
      if (dist > 0.05) {
        dir.normalize();
        const speed = 4.2 * this.difficulty.speed * speedMult;
        const dx = dir.x * speed * dt;
        const dz = dir.z * speed * dt;
        this._tryMove(dx, dz);
        if (this.state === STATE.PATROL || this.state === STATE.CHASE || this.state === STATE.COVER) {
          this.yaw = Math.atan2(-dir.x, -dir.z);
        }
      }
    }
  }

  _tryMove(dx, dz) {
    // Mouvement simple avec arrêt sur collision (pas de sliding complet, suffisant)
    const r = 0.45;
    const nx = this.position.x + dx;
    const nz = this.position.z + dz;
    let blocked = false;
    for (const c of this.colliders) {
      if (nx + r > c.min.x && nx - r < c.max.x &&
          this.position.y + 1.5 > c.min.y && this.position.y < c.max.y &&
          nz + r > c.min.z && nz - r < c.max.z) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      this.position.x = nx;
      this.position.z = nz;
    }
    // Limites de l'arène
    this.position.x = Math.max(-38, Math.min(38, this.position.x));
    this.position.z = Math.max(-38, Math.min(38, this.position.z));
    this.position.y = 0.1;
  }

  _aimAt(target, dt) {
    const eye = this.eyePosition;
    const tp = target.headPosition ?? target.eyePosition ?? target.position;
    const dir = new THREE.Vector3().subVectors(tp, eye);
    const targetYaw = Math.atan2(-dir.x, -dir.z);
    // Interpolation pour simuler temps de réaction
    const lerpFactor = Math.min(1, dt * (6 + (1 - this.difficulty.reaction) * 10));
    this.yaw = THREE.MathUtils.lerp(this.yaw, targetYaw, lerpFactor);
  }

  _tryShoot(now) {
    if (this.reloading || !this.target) return;
    const msBetween = 60000 / (this.weapon.fireRate * this.difficulty.fireRate);
    if (now - this.lastShotTime < msBetween) return;

    // Délai de réaction avant le premier tir
    if (now < this.nextFireTime) return;

    if (this.ammoInMag <= 0) {
      this._startReload(now);
      return;
    }

    this.lastShotTime = now;
    this.ammoInMag--;

    const eye = this.eyePosition;
    const tp = this.target.headPosition ?? this.target.eyePosition ?? this.target.position;

    // Précision basée sur la difficulté + distance
    const dist = eye.distanceTo(tp);
    const errorCone = (1 - this.difficulty.accuracy) * 0.12 + dist * 0.002;
    const dir = new THREE.Vector3().subVectors(tp, eye).normalize();
    dir.x += (Math.random() - 0.5) * errorCone;
    dir.y += (Math.random() - 0.5) * errorCone;
    dir.z += (Math.random() - 0.5) * errorCone;
    dir.normalize();

    this.onShoot?.(this, eye, dir, this.weapon);

    // Prochain délai de réaction seulement après avoir perdu la cible
    if (!this._hadTargetLastThink) {
      this.nextFireTime = now + this.difficulty.reaction * 1000;
    }
    this._hadTargetLastThink = true;
  }

  _updateVisual() {
    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.mesh.visible = this.alive;
  }

  takeDamage(amount, attackerId) {
    if (!this.alive) return false;
    this.health -= amount;
    // Riposte immédiate : on cherche l'attaquant via callback externe si nécessaire
    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      this.deaths++;
      this.mesh.visible = false;
      this.respawnAt = performance.now() + 3000;
      return true;
    }
    return false;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}

/**
 * Gestionnaire de bots : création, tick, collisions avec joueurs.
 */
export class BotManager {
  constructor(scene, colliders) {
    this.scene = scene;
    this.colliders = colliders;
    this.bots = [];
    this.onBotShoot = null; // (bot, origin, dir, weapon) => void
  }

  spawn(count, difficulty, teams, spawnPoints) {
    this.clear();
    for (let i = 0; i < count; i++) {
      const team = teams[i % teams.length];
      const points = spawnPoints[team] ?? spawnPoints.A;
      const spawn = points[i % points.length].clone();
      // léger décalage pour éviter superposition
      spawn.x += (Math.random() - 0.5) * 2;
      spawn.z += (Math.random() - 0.5) * 2;

      const bot = new Bot(this.scene, this.colliders, {
        id: i + 1000,
        nickname: `Bot_${team}_${i}`,
        team,
        difficulty,
        spawn,
      });
      bot.onShoot = (b, o, d, w) => this.onBotShoot?.(b, o, d, w);
      this.bots.push(bot);
    }
  }

  update(dt, now, candidates) {
    for (const b of this.bots) {
      if (!b.alive && now >= b.respawnAt) {
        const points = candidates.spawnPoints?.[b.team] ?? candidates.spawnPoints?.A ?? [new THREE.Vector3(0, 0.1, 0)];
        const sp = points[Math.floor(Math.random() * points.length)].clone();
        sp.x += (Math.random() - 0.5) * 2;
        sp.z += (Math.random() - 0.5) * 2;
        b.respawn(sp);
      }
      b.update(dt, now, candidates.targets);
    }
  }

  getAlive() { return this.bots.filter(b => b.alive); }
  getAll() { return this.bots; }

  clear() {
    for (const b of this.bots) b.dispose();
    this.bots = [];
  }
}
