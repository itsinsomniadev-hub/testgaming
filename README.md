# 🎯 Operation: Arena — FPS multijoueur (JS + Three.js)

FPS multijoueur inspiré de Call of Duty. Version **solo contre bots** jouable
immédiatement dans un navigateur (aucun serveur requis), et **mode réseau**
via un serveur autoritaire Node.js.

## Stack

- **Client** : JavaScript ES Modules + [Three.js](https://threejs.org/) via CDN
- **Serveur** : Node.js + `ws` (WebSocket)
- **Assets** : 100 % procéduraux (aucun fichier externe)
- **Transport** : JSON sur WebSocket

## Fonctionnalités

- 🎮 Vue FPS : souris (Pointer Lock), WASD, saut, accroupi, sprint
- 🔫 Tir hitscan : dispersion, recul, cadence, rechargement (R)
- ❤️ Santé + régénération, respawn 3 s, invulnérabilité 1.5 s
- 🤖 Bots avec FSM (`Idle / Patrol / Chase / Attack / Cover / Reload`) et 4 difficultés
- 🗺️ Arène urbaine symétrique 80×80, modes **FFA / TDM / CTF**
- 🖥️ HUD complet : santé, munitions, timer, killfeed, minimap, crosshair, hitmarker
- 🌐 Lobby multijoueur : pseudo, équipe, prêt/start, serveur autoritaire

## Installation

### Prérequis
- Node.js ≥ 18
- Un navigateur moderne (Chrome/Firefox/Edge)

### Étapes

```bash
# 1. Cloner / dézipper le projet
cd fps-cod-like

# 2. Installer la dépendance serveur
npm init -y
npm install ws

# 3. Lancer le serveur de fichiers statiques + WebSocket
#    (le serveur WebSocket écoute sur :8080)
node server/server.js
