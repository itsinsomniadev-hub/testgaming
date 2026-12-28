/**
 * Génération procédurale d'une arène urbaine symétrique.
 * Retourne la liste des colliders (AABB) pour le mouvement et le raycast.
 */
import * as THREE from 'three';

export function buildArena(scene) {
  const colliders = [];   // { min:Vector3, max:Vector3 }
  const meshes = [];

  const addBox = (x, y, z, w, h, d, color) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    meshes.push(mesh);

    colliders.push({
      min: new THREE.Vector3(x - w / 2, y - h / 2, z - d / 2),
      max: new THREE.Vector3(x + w / 2, y + h / 2, z + d / 2),
    });
    return mesh;
  };

  // Sol (80 x 80)
  const groundGeo = new THREE.PlaneGeometry(80, 80);
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 1 });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Murs périmétriques
  addBox(0, 3, -40, 80, 6, 1, 0x555a66);
  addBox(0, 3,  40, 80, 6, 1, 0x555a66);
  addBox(-40, 3, 0, 1, 6, 80, 0x555a66);
  addBox( 40, 3, 0, 1, 6, 80, 0x555a66);

  // Symétrie centrale : on place un objet et son miroir
  const sym = (x, y, z, w, h, d, color) => {
    addBox(x, y, z, w, h, d, color);
    if (x !== 0 && z !== 0) addBox(-x, y, -z, w, h, d, color);
    else if (x !== 0) addBox(-x, y, z, w, h, d, color);
    else if (z !== 0) addBox(x, y, -z, w, h, d, color);
  };

  // Bâtiments principaux (4 coins)
  sym(25, 5, 25, 12, 10, 12, 0x6b7280);
  // Bâtiments centraux
  sym(15, 4, 0, 6, 8, 10, 0x8a8f99);
  // Couvertures basses
  sym(8, 1, 8, 3, 2, 3, 0x9aa0aa);
  sym(20, 1, 6, 4, 2, 2, 0x9aa0aa);
  sym(12, 1, -12, 2, 2, 5, 0x9aa0aa);
  // Piliers
  sym(0, 3, 15, 1.5, 6, 1.5, 0x7a808a);
  // Couloirs latéraux
  sym(30, 2, 0, 2, 4, 12, 0x7a808a);
  // Caisses
  sym(5, 0.75, -5, 1.5, 1.5, 1.5, 0xa0a6b0);

  // Zone centrale : plateforme surélevée
  addBox(0, 0.5, 0, 10, 1, 10, 0x666c78);

  return { colliders, meshes, ground };
}

/**
 * Points de spawn (symétriques).
 * Team A = côté -X, Team B = côté +X.
 */
export const SPAWN_POINTS = {
  A: [
    new THREE.Vector3(-34, 0.1, -20),
    new THREE.Vector3(-34, 0.1, -10),
    new THREE.Vector3(-34, 0.1,  10),
    new THREE.Vector3(-34, 0.1,  20),
  ],
  B: [
    new THREE.Vector3( 34, 0.1, -20),
    new THREE.Vector3( 34, 0.1, -10),
    new THREE.Vector3( 34, 0.1,  10),
    new THREE.Vector3( 34, 0.1,  20),
  ],
};

export const FLAG_POSITIONS = {
  A: new THREE.Vector3(-30, 0, 0),
  B: new THREE.Vector3( 30, 0, 0),
};
