/**
 * Logique de modes de jeu et de score (partagée entre solo et réseau).
 */
import { GAMEMODES, MATCH_DURATION } from '../../shared/protocol.js';

export class GameMode {
  constructor(mode, player, bots, flags) {
    this.mode = mode;
    this.player = player;
    this.bots = bots;
    this.flags = flags;  // pour CTF : { A: mesh, B: mesh } avec carriedBy
    this.scoreA = 0;
    this.scoreB = 0;
    this.scoreLimit = mode === GAMEMODES.CTF ? 3 : 30;
    this.startTime = performance.now();
    this.endTime = this.startTime + MATCH_DURATION;
    this.finished = false;
    this.killfeed = [];
  }

  addKill(killer, victim, weaponName) {
    const entry = {
      killer: killer?.nickname ?? 'World',
      victim: victim?.nickname ?? '???',
      killerTeam: killer?.team ?? 'NONE',
      victimTeam: victim?.team ?? 'NONE',
      weapon: weaponName,
      time: performance.now(),
    };
    this.killfeed.push(entry);
    if (this.killfeed.length > 6) this.killfeed.shift();

    // Score
    if (this.mode === GAMEMODES.FFA) {
      if (killer) killer.kills = (killer.kills ?? 0) + 1;
    } else if (this.mode === GAMEMODES.TDM || this.mode === GAMEMODES.CTF) {
      if (killer?.team === 'A') this.scoreA++;
      else if (killer?.team === 'B') this.scoreB++;
    }

    if (this.scoreA >= this.scoreLimit || this.scoreB >= this.scoreLimit) {
      this.finished = true;
    }
  }

  tickScoreForFlag(team) {
    if (this.mode !== GAMEMODES.CTF) return;
    if (team === 'A') this.scoreA++;
    else if (team === 'B') this.scoreB++;
    if (this.scoreA >= this.scoreLimit || this.scoreB >= this.scoreLimit) {
      this.finished = true;
    }
  }

  remainingMs() {
    return Math.max(0, this.endTime - performance.now());
  }

  update() {
    if (this.remainingMs() <= 0 && !this.finished) {
      this.finished = true;
    }
  }

  getScores() {
    return { A: this.scoreA, B: this.scoreB };
  }
}
