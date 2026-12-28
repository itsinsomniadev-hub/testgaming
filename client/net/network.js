/**
 * Client WebSocket.
 * Reçoit les snapshots serveur et applique les états.
 * Version fonctionnelle mais simplifiée : le serveur fait autorité sur les tirs
 * et la santé ; le client prédit le mouvement local.
 */
import { C2S, S2C, TICK_RATE } from '../../shared/protocol.js';
import * as THREE from 'three';

export class NetworkClient {
  constructor(callbacks) {
    this.cb = callbacks;
    this.ws = null;
    this.id = null;
    this.players = new Map(); // id -> { position:Vector3, yaw, team, nickname, health, alive }
    this.renderer = null;
    this.remoteMeshes = new Map();
    this.inputSeq = 0;
  }

  connect(nickname, team, mode) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const host = location.hostname || 'localhost';
    const url = `${proto}://${host}:8080`;
    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this._send(C2S.JOIN, { nickname, team, mode });
    };
    this.ws.onmessage = (ev) => this._onMessage(ev);
    this.ws.onerror = () => this.cb.onError?.('WebSocket error');
    this.ws.onclose = () => this.cb.onDisconnect?.();
  }

  setReady(ready) {
    this._send(C2S.READY, { ready });
  }

  _send(type, payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type, ...payload }));
  }

  _onMessage(ev) {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    switch (msg.type) {
      case S2C.WELCOME:
        this.id = msg.id;
        this.cb.onWelcome?.(msg);
        break;
      case S2C.LOBBY_STATE:
        this.cb.onLobby?.(msg);
        break;
      case S2C.MATCH_START:
        this.cb.onMatchStart?.(msg);
        break;
      case S2C.SNAPSHOT:
        this._applySnapshot(msg);
        break;
      case S2C.KILL:
        this.cb.onKill?.(msg);
        break;
      case S2C.ERROR_MSG:
        this.cb.onError?.(msg.message);
        break;
      default:
        break;
    }
  }

  _applySnapshot(msg) {
    for (const p of msg.players) {
      this.players.set(p.id, {
        id: p.id,
        position: new THREE.Vector3(p.p[0], p.p[1], p.p[2]),
        yaw: p.y,
        team: p.team,
        nickname: p.n,
        health: p.hp,
        alive: p.alive,
      });
    }
    this.cb.onSnapshot?.(this.players);
  }

  attachToRenderer(renderer) {
    this.renderer = renderer;
    // Création des meshes distants à la demande
    this._renderLoop();
  }

  _renderLoop() {
    if (!this.renderer) return;
    for (const [id, p] of this.players) {
      if (id === this.id) continue; // le joueur local est rendu par Player
      let mesh = this.remoteMeshes.get(id);
      if (!mesh) {
        const g = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(0.6, 1.2, 0.4),
          new THREE.MeshStandardMaterial({ color: p.team === 'A' ? 0x4da6ff : 0xff6b6b })
        );
        body.position.y = 0.9;
        const head = new THREE.Mesh(
          new THREE.BoxGeometry(0.35, 0.35, 0.35),
          new THREE.MeshStandardMaterial({ color: 0xe0c0a0 })
        );
        head.position.y = 1.7;
        g.add(body, head);
        this.renderer.scene.add(g);
        mesh = g;
        this.remoteMeshes.set(id, g);
      }
      mesh.position.copy(p.position);
      mesh.rotation.y = p.yaw;
      mesh.visible = p.alive;
    }
    requestAnimationFrame(() => this._renderLoop());
  }

  sendInput(state) {
    this.inputSeq++;
    this._send(C2S.INPUT, { seq: this.inputSeq, ...state });
  }

  disconnect() {
    if (this.ws) this.ws.close();
  }
}
