import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// Sword-slash visual effects (public/models/attack_slashes.glb: six flat, textured arcs ~14.5 units across, facing the camera).
// skin 0 purple crescent | 1 orange crescent | 5 pale-blue crescent (big swirling slashes)  /  2 blue | 3 red | 4 purple: thin streak rings (speed lines).
// Each effect is one arc that fades in, sweeps (rotates from a0 to a1) while growing a little, and fades out; additive blending so it glows. Nothing here hurts anything: damage is Bullets.slash.
export const SKIN = { purple: 0, orange: 1, blueStreak: 2, redStreak: 3, violetStreak: 4, ice: 5 } as const;
export interface FxOpts { a0?: number; a1?: number; size?: number; life?: number; sx?: number; sy?: number; z?: number; power?: number }   // angles in radians (for a effect facing +x; mirrored when dir < 0)
type Inst = { g: THREE.Group; m: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; life: number; a0: number; a1: number; s: number; sx: number; sy: number; dir: number; power: number };
const ease = (u: number) => 1 - (1 - u) * (1 - u);
export class SlashFx {
  private pool: Inst[] = []; private geos: THREE.BufferGeometry[] = []; private maps: THREE.Texture[] = []; ready = false;
  constructor(private scene: THREE.Scene, base = 'models/') {
    new GLTFLoader().load(base + 'attack_slashes.glb', gl => {
      gl.scene.traverse(o => { const me = o as THREE.Mesh; if (!me.isMesh) return; const mt = me.material as THREE.MeshStandardMaterial; me.updateWorldMatrix(true, false); this.geos.push(me.geometry.clone().applyMatrix4(me.matrixWorld)); this.maps.push(mt.map!); });
      for (let i = 0; i < 14; i++) {
        const mat = new THREE.MeshBasicMaterial({ map: this.maps[0], transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
        const m = new THREE.Mesh(this.geos[0], mat); m.frustumCulled = false; m.renderOrder = 14; const g = new THREE.Group(); g.add(m); g.visible = false; scene.add(g);
        this.pool.push({ g, m, mat, t: 1, life: 1, a0: 0, a1: 0, s: 1, sx: 1, sy: 1, dir: 1, power: 1 });
      }
      this.ready = true;
    }, undefined, e => console.warn('slashfx: could not load attack_slashes.glb', e));
  }
  /** Start an arc at (x, y) in the game plane; `dir` = which way the character faces (+1 / -1). The arc's bulge points the way he faces. */
  spawn(skin: number, x: number, y: number, dir: number, o: FxOpts = {}) {
    if (!this.ready) return; const p = this.pool.find(p => p.t >= p.life) ?? this.pool[0], k = skin % this.geos.length;
    p.m.geometry = this.geos[k]; p.mat.map = this.maps[k]; p.t = 0; p.life = o.life ?? 0.26; p.a0 = o.a0 ?? 1; p.a1 = o.a1 ?? -1; p.s = o.size ?? 0.2; p.sx = o.sx ?? 1; p.sy = o.sy ?? 1; p.dir = dir >= 0 ? 1 : -1; p.power = o.power ?? 1.5;
    p.g.position.set(x, y, o.z ?? 0.7); p.g.visible = true;
  }
  update(dt: number) {
    for (const p of this.pool) {
      if (p.t >= p.life) { p.g.visible = false; continue; }
      p.t += dt; const u = Math.min(1, p.t / p.life), e = ease(u), fade = u < 0.15 ? u / 0.15 : Math.pow(1 - (u - 0.15) / 0.85, 1.5);
      p.mat.color.setScalar(p.power * fade); p.m.rotation.z = p.a0 + (p.a1 - p.a0) * e;
      const s = p.s * (0.7 + 0.4 * e); p.g.scale.set(p.dir * s * p.sx, s * p.sy, s);       // x < 0 mirrors the arc for a character facing left
    }
  }
}
