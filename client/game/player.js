/**
 * Contrôleur joueur FPS.
 * - Mouvement WASD + souris (Pointer Lock)
 * - Saut, accroupi, sprint
 * - Collisions AABB simples avec la map
 * - Tir hitscan avec dispersion, recul, cadence
 * - Munitions / rechargement
 * - Santé + régénération
 */
import * as THREE from 'three';
import { WEAPONS } from './weapons.js';

const GRAVITY = 22;
const WALK_SPEED = 5.2;
const SPRINT_MULT = 1.6;
const CROUCH_MULT = 0.55;
const JUMP_VELOCITY = 7.2;
const PLAYER_RADIUS = 0.4;
const EYE_HEIGHT = 1.65;
const CROUCH_EYE = 1.0;
const HEALTH_MAX = 100;
const REGEN_DELAY = 4.0;      // s sans dégâts
const REGEN_RATE = 18;        // pv/s

export class Player {
  constructor(renderer, colliders, callbacks) {
    this.renderer = renderer;
    this.camera = renderer.camera;
    this.colliders = colliders;
    this.callbacks = callbacks; // { onShoot, onHit, onDamaged, onDeath, onReloadStart, onReloadEnd }

    this.position = new THREE.Vector3(0, 0.1, 0);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;

    this.onGround = false;
    this.sprinting = false;
    this.crouching = false;

    // Santé
    this.health = HEALTH_MAX;
    this.alive = true;
    this.invulnerableUntil = 0;
    this.lastDamageTime = -999;

    // Arme
    this.weapon = WEAPONS.rifle;
    this.ammoInMag = this.weapon.magazine;
    this.ammoReserve = this.weapon.reserveMax;
    this.lastShotTime = 0;
    this.reloading = false;
    this.reloadEndTime = 0;

    // Dispersion & recul
    this.currentSpread = this.weapon.spread;
    this.recoilPitch = 0;
    this.recoilYaw = 0;

    // Inputs
    this.keys = {};
    this.mouseDown = false;
    this.mouseSensitivity = 1.0;

    // État réseau (pour le multi)
    this.id = 0;
    this.nickname = 'Player';
    this.team = 'A';

    // Stats
    this.kills = 0;
    this.deaths = 0;
    this.assists = 0;

    // Viewmodel simple (rectangle = arme)
    this._buildViewmodel();
    this._bindInputs();
  }

  _buildViewmodel() {
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x20232a, roughness: 0.4, metalness: 0.6 });
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.55), gunMat);
    gun.position.set(0.22, -0.2, -0.45);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.35), gunMat);
    barrel.position.set(0.22, -0.17, -0.85);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.12), new THREE.MeshStandardMaterial({ color: 0x8b6b4a }));
    hand.position.set(0.22, -0.25, -0.3);

    this.gunGroup = new THREE.Group();
    this.gunGroup.add(gun, barrel, hand);
    this.renderer.viewmodel.add(this.gunGroup);

    // Muzzle flash (sprite simple)
    this.muzzle = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xffdd55, transparent: true, opacity: 0 })
    );
    this.muzzle.position.set(0.22, -0.17, -1.05);
    this.renderer.viewmodel.add(this.muzzle);
  }

  _bindInputs() {
    document.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.code === 'KeyR') this._tryReload();
    });
    document.addEventListener('keyup', (e) => { this.keys[e.code] = false; });

    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== this.renderer.webgl.domElement) return;
      const sens = 0.0022 * this.mouseSensitivity;
      this.yaw   -= e.movementX * sens;
      this.pitch -= e.movementY * sens;
      this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch));
    });

    document.addEventListener('mousedown', (e) => {
      if (document.pointerLockElement !== this.renderer.webgl.domElement) return;
      if (e.button === 0) this.mouseDown = true;
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
  }

  requestPointerLock() {
    this.renderer.webgl.domElement.requestPointerLock();
  }

  setSensitivity(v) { this.mouseSensitivity = v; }

  spawnAt(pos, team) {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.health = HEALTH_MAX;
    this.alive = true;
    this.ammoInMag = this.weapon.magazine;
    this.ammoReserve = this.weapon.reserveMax;
    this.reloading = false;
    this.invulnerableUntil = performance.now() + 1500;
    this.team = team;
    // Orientation vers le centre
    this.yaw = Math.atan2(-pos.x, -pos.z);
    this.pitch = 0;
  }

  get eyeHeight() {
    return this.crouching ? CROUCH_EYE : EYE_HEIGHT;
  }

  /** Mise à jour physique + tir, appelée chaque frame */
  update(dt, now) {
    if (!this.alive) return;

    // --- Mouvement horizontal ---
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    let wish = new THREE.Vector3();
    if (this.keys['KeyW']) wish.add(forward);
    if (this.keys['KeyS']) wish.sub(forward);
    if (this.keys['KeyD']) wish.add(right);
    if (this.keys['KeyA']) wish.sub(right);
    if (wish.lengthSq() > 0) wish.normalize();

    this.crouching = !!this.keys['ControlLeft'] || !!this.keys['ControlRight'];
    this.sprinting = !!this.keys['ShiftLeft'] && !this.crouching && this.keys['KeyW'] && !this.mouseDown;

    let speed = WALK_SPEED;
    if (this.sprinting) speed *= SPRINT_MULT;
    if (this.crouching) speed *= CROUCH_MULT;

    this.velocity.x = wish.x * speed;
    this.velocity.z = wish.z * speed;

    // Saut
    if (this.keys['Space'] && this.onGround && !this.crouching) {
      this.velocity.y = JUMP_VELOCITY;
      this.onGround = false;
    }

    // Gravité
    this.velocity.y -= GRAVITY * dt;

    // Intégration + collisions
    this._moveWithCollisions(dt);

    // Recul : récupération
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, this.weapon.recoilRecovery, dt);
    this.recoilYaw   = THREE.MathUtils.damp(this.recoilYaw,   0, this.weapon.recoilRecovery, dt);
    this.currentSpread = THREE.MathUtils.damp(this.currentSpread, this.weapon.spread, 8, dt);

    // Rechargement
    if (this.reloading && now >= this.reloadEndTime) {
      this.reloading = false;
      const need = this.weapon.magazine - this.ammoInMag;
      const take = Math.min(need, this.ammoReserve);
      this.ammoInMag += take;
      this.ammoReserve -= take;
      this.callbacks.onReloadEnd?.();
    }

    // Tir automatique
    const msBetween = 60000 / this.weapon.fireRate;
    if (this.mouseDown && !this.reloading && now - this.lastShotTime >= msBetween) {
      this._tryShoot(now);
    }

    // Régénération santé
    if (now - this.lastDamageTime > REGEN_DELAY * 1000 && this.health < HEALTH_MAX) {
      this.health = Math.min(HEALTH_MAX, this.health + REGEN_RATE * dt);
    }

    // Caméra
    this.camera.position.set(
      this.position.x,
      this.position.y + this.eyeHeight,
      this.position.z
    );
    this.camera.rotation.set(this.pitch + this.recoilPitch, this.yaw + this.recoilYaw, 0, 'YXZ');
  }

  _moveWithCollisions(dt) {
    const p = this.position;
    const r = PLAYER_RADIUS;

    // Axe X
    p.x += this.velocity.x * dt;
    this._resolveAxis('x', r);

    // Axe Z
    p.z += this.velocity.z * dt;
    this._resolveAxis('z', r);

    // Axe Y
    p.y += this.velocity.y * dt;
    if (p.y < 0) { p.y = 0; this.velocity.y = 0; this.onGround = true; }
    else this.onGround = false;

    // Collisions verticales (dalles)
    for (const c of this.colliders) {
      if (
        p.x + r > c.min.x && p.x - r < c.max.x &&
        p.z + r > c.min.z && p.z - r < c.max.z
      ) {
        if (this.velocity.y <= 0 && p.y < c.max.y && p.y > c.max.y - 0.8) {
          p.y = c.max.y;
          this.velocity.y = 0;
          this.onGround = true;
        }
      }
    }
  }

  _resolveAxis(axis, r) {
    const p = this.position;
    for (const c of this.colliders) {
      if (p.y + 1.5 < c.min.y || p.y > c.max.y) continue; // pas de chevauchement vertical
      if (axis === 'x') {
        if (p.x + r > c.min.x && p.x - r < c.max.x &&
            p.z + r > c.min.z && p.z - r < c.max.z) {
          if (p.x > (c.min.x + c.max.x) / 2) p.x = c.max.x + r;
          else p.x = c.min.x - r;
        }
      } else {
        if (p.x + r > c.min.x && p.x - r < c.max.x &&
            p.z + r > c.min.z && p.z - r < c.max.z) {
          if (p.z > (c.min.z + c.max.z) / 2) p.z = c.max.z + r;
          else p.z = c.min.z - r;
        }
      }
    }
  }

  _tryReload() {
    if (this.reloading || this.ammoInMag === this.weapon.magazine || this.ammoReserve === 0) return;
    this.reloading = true;
    this.reloadEndTime = performance.now() + this.weapon.reloadTime * 1000;
    this.callbacks.onReloadStart?.();
  }

  _tryShoot(now) {
    if (this.ammoInMag <= 0) {
      this._tryReload();
      return;
    }
    this.ammoInMag--;
    this.lastShotTime = now;

    // Recul + dispersion
    this.recoilPitch += this.weapon.recoilPitch;
    this.recoilYaw += (Math.random() - 0.5) * this.weapon.recoilYaw * 2;
    this.currentSpread = Math.min(this.weapon.spreadMax, this.currentSpread + this.weapon.spreadPerShot);

    // Direction avec dispersion aléatoire (cône)
    const dir = new THREE.Vector3(0, 0, -1)
      .applyEuler(this.camera.rotation)
      .normalize();
    const spreadAngle = this.currentSpread;
    dir.x += (Math.random() - 0.5) * spreadAngle * 2;
    dir.y += (Math.random() - 0.5) * spreadAngle * 2;
    dir.z += (Math.random() - 0.5) * spreadAngle * 2;
    dir.normalize();

    const origin = this.camera.position.clone();

    // Muzzle flash visuel
    this.muzzle.material.opacity = 0.9;
    this.gunGroup.position.z = 0.04; // kick

    // Animation de recul du viewmodel
    setTimeout(() => {
      this.muzzle.material.opacity = 0;
      this.gunGroup.position.z = 0;
    }, 50);

    this.callbacks.onShoot?.(origin, dir, this.weapon);
  }

  /** Appelé par le système de combat (local ou serveur) */
  takeDamage(amount, attackerId) {
    if (!this.alive) return false;
    if (performance.now() < this.invulnerableUntil) return false;

    this.health -= amount;
    this.lastDamageTime = performance.now();
    this.callbacks.onDamaged?.(amount, attackerId);

    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      this.deaths++;
      this.callbacks.onDeath?.(attackerId);
      return true;
    }
    return false;
  }
}
