/**
 * Définition des armes. Hitscan : le tir trace un rayon immédiat depuis la caméra.
 */

export const WEAPONS = {
  rifle: {
    name: 'AR-15',
    magazine: 30,
    reserveMax: 90,
    fireRate: 600,        // coups/min
    damage: 26,
    headshotMult: 2.0,
    spread: 0.008,        // rad
    spreadPerShot: 0.004,
    spreadMax: 0.045,
    recoilPitch: 0.012,   // rad par tir
    recoilYaw: 0.004,
    recoilRecovery: 6.0,  // rad/s
    reloadTime: 2.0,      // s
    automatic: true,
  },
};
