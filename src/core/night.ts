import * as THREE from 'three';

/** What the hour and the weather do to surfaces. Shared uniforms: `Daylight` sets them, materials read them. */
export const night = {
  /** 0..1: share of windows with a light on. */
  lit: { value: 0 },
  /** 0..1: street lamps. */
  lamps: { value: 0 },
  /** 0..1: rain-soaked ground. */
  wet: { value: 0 },
  /** Light on the ground from street lamps near the viewer, seen from above. */
  lampMap: { value: null as THREE.Texture | null },
  /** Its corner (x, z) and size in metres. */
  lampAt: { value: new THREE.Vector3(0, 0, 1) },
  /** Satellite colour of the ground, and the map area it covers: x, z of the corner, width, depth. */
  earth: { value: null as THREE.Texture | null },
  earthAt: { value: new THREE.Vector4(0, 0, 1, 1) },
};
