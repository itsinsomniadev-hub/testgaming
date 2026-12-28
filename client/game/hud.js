/**
 * HUD DOM : santé, munitions, score, timer, killfeed, minimap, hitmarker.
 */
import { GAMEMODES } from '../../shared/protocol.js';

export class HUD {
  constructor() {
    this.root = document.getElementById('hud');
    this.healthFill = document.getElementById('health-fill');
    this.healthText = document.getElementById('health-text');
    this.ammoMag = document.getElementById('ammo-mag');
    this.ammoReserve = document.getElementById('ammo-reserve');
    this.kda = document.getElementById('kda');
    this.scoreA = document.getElementById('score-team-a');
    this.scoreB = document.getElementById('score-team-b');
    this.timerEl = document.getElementById('timer');
    this.modeLabel = document.getElementById('mode-label');
    this.killfeedEl = document.getElementById('killfeed');
    this.hitmarker = document.getElementById('hitmarker');
    this.damageVignette = document.getElementById('damage-vignette');
    this.reloadHint = document.getElementById('reload-hint');
    this.minimap = document.getElementById('minimap');
    this.mmCtx = this.minimap.getContext('2d');

    this._hitmarkerTimeout = null;
    this._vignetteTimeout = null;
  }

  show() { this.root.classList.remove('hidden'); }
  hide() { this.root.classList.add('hidden'); }

  update(dt, player, gm, allEntities) {
    // Santé
    const hp = Math.max(0, Math.round(player.health));
    this.healthFill.style.width = `${hp}%`;
    this.healthText.textContent = hp;

    // Munitions
    this.ammoMag.textContent = player.ammoInMag;
    this.ammoReserve.textContent = player.ammoReserve;

    // K/D
    this.kda.textContent = `K/D : ${player.kills} / ${player.deaths}`;

    // Score
    const scores = gm.getScores();
    if (gm.mode === GAMEMODES.FFA) {
      this.scoreA.textContent = player.kills;
      this.scoreB.textContent = gm.scoreLimit;
    } else {
      this.scoreA.textContent = scores.A;
      this.scoreB.textContent = scores.B;
    }
    this.modeLabel.textContent = gm.mode.toUpperCase();

    // Timer
    const ms = gm.remainingMs();
    const total = Math.floor(ms / 1000);
    const m = Math.floor(total / 60).toString().padStart(2, '0');
    const s = (total % 60).toString().padStart(2, '0');
    this.timerEl.textContent = `${m}:${s}`;

    // Reload hint
    this.reloadHint.classList.toggle('hidden', !player.reloading);

    // Killfeed (re-render simple)
    this._renderKillfeed(gm.killfeed);

    // Minimap
    this._renderMinimap(player, allEntities, gm);
  }

  _renderKillfeed(feed) {
    // On ne reconstruit que si nécessaire : pour simplicité, diff basé sur longueur
    // Les entrées sont retirées par CSS animation, on force le re-render
    // Pour éviter le scintillement, on ne fait rien si déjà rendu
    // (approche simple : on recrée les 6 entrées seulement si changé)
    // Ici on utilise une signature pour éviter le spam DOM
    const sig = feed.map(e => `${e.killer}->${e.victim}`).join('|');
    if (this._lastFeedSig === sig) return;
    this._lastFeedSig = sig;

    this.killfeedEl.innerHTML = '';
    for (const e of feed) {
      const div = document.createElement('div');
      div.className = 'kill-entry';
      div.innerHTML = `<span class="k">${e.killer}</span>
                       <span class="w">[${e.weapon}]</span>
                       <span class="v">${e.victim}</span>`;
      this.killfeedEl.appendChild(div);
    }
  }

  _renderMinimap(player, entities, gm) {
    const ctx = this.mmCtx;
    const W = this.minimap.width;
    const H = this.minimap.height;
    const scale = W / 80;  // arène 80x80

    ctx.clearRect(0, 0, W, H);
    // Fond
    ctx.fillStyle = 'rgba(10,15,25,0.7)';
    ctx.fillRect(0, 0, W, H);

    // Grille / repères
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 10; i < 80; i += 20) {
      ctx.beginPath();
      ctx.moveTo(i * scale, 0); ctx.lineTo(i * scale, H); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * scale); ctx.lineTo(W, i * scale); ctx.stroke();
    }

    const toScreen = (x, z) => [ (x + 40) * scale, (z + 40) * scale ];

    // Entités
    for (const e of entities) {
      if (!e.alive) continue;
      if (e === player) continue;
      const [sx, sy] = toScreen(e.position.x, e.position.z);
      ctx.fillStyle = (e.team === 'A') ? '#4da6ff' : (e.team === 'B' ? '#ff6b6b' : '#aaaaaa');
      ctx.beginPath();
      ctx.arc(sx, sy, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Flags en CTF
    if (gm.mode === GAMEMODES.CTF && gm.flags) {
      for (const team of ['A', 'B']) {
        const f = gm.flags[team];
        if (!f) continue;
        const pos = f.carriedBy ? f.carriedBy.position : f.position;
        const [fx, fy] = toScreen(pos.x, pos.z);
        ctx.fillStyle = team === 'A' ? '#4da6ff' : '#ff6b6b';
        ctx.fillRect(fx - 4, fy - 6, 8, 10);
        ctx.strokeStyle = '#fff';
        ctx.strokeRect(fx - 4, fy - 6, 8, 10);
      }
    }

    // Joueur : flèche orientée
    const [px, py] = toScreen(player.position.x, player.position.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-player.yaw);
    ctx.fillStyle = '#5cb85c';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4, 5);
    ctx.lineTo(-4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  showHitmarker() {
    this.hitmarker.classList.add('show');
    clearTimeout(this._hitmarkerTimeout);
    this._hitmarkerTimeout = setTimeout(() => {
      this.hitmarker.classList.remove('show');
    }, 90);
  }

  flashDamage() {
    this.damageVignette.classList.add('hit');
    clearTimeout(this._vignetteTimeout);
    this._vignetteTimeout = setTimeout(() => {
      this.damageVignette.classList.remove('hit');
    }, 250);
  }
}
