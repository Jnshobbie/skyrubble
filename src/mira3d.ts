import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Retarget, bake, MANNEQUIN, MIXAMO } from './retarget';
// Mira = the girl you rescue (public/models/sakura_recolored.glb: 19-bone rig, T-pose, faces +z, ~1.9 tall, own clips idle / walk / run / wave).
// The sword clips (public/models/sword_anims.glb) were made on another skeleton, so they are RETARGETED onto her (see retarget.ts) while she is in sword mode.
// The sword (public/models/stylized_sword.glb) follows the mannequin's right hand, so it always sits in the grip of the animation whatever Mira's hand twist is.
export const SWORD_CLIPS = ['swordIdle', 'slash', 'combo', 'heavy', 'dash', 'recoveryA', 'recoveryB'] as const;
export type SwordClip = typeof SWORD_CLIPS[number];
const SCALE = 0.9, SWORD_LEN = 0.95;                              // Mira is 1.7 tall in the game; sword length in her own (unscaled) units
const GRIP = new THREE.Vector3(-0.006, 0.11, 0.002);              // grip centre in the mannequin's right-hand space (measured from its finger bones)
const BLADE = new THREE.Vector3(-0.01, 0.24, 0.97).normalize();   // direction the blade points, in the same space (the axis the fingers curl around)
const EDGE = new THREE.Vector3(0, 1, 0).addScaledVector(BLADE, -BLADE.y).normalize();   // cutting edge side = the way the fingers point
const BASIS = new THREE.Matrix4().makeBasis(EDGE, BLADE, EDGE.clone().cross(BLADE));      // sword x (edge) / y (blade) / z (flat) -> hand space
const GRIP_FRAC = 0.1;                                            // where the grip is along the sword, from the pommel (fraction of its length)
/** The sword model fitted to a grip pivot: long axis = y (pommel at the bottom), scaled to SWORD_LEN, pivoting around the grip point. Returns a group whose origin is the grip. */
export function buildSword(s: THREE.Object3D): THREE.Group {
  s.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(s), size = box.getSize(new THREE.Vector3()), k = SWORD_LEN / size.y;
  s.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + size.y * GRIP_FRAC), -(box.min.z + box.max.z) / 2); const g = new THREE.Group(); g.scale.setScalar(k); g.add(s);
  s.traverse(o => { const me = o as THREE.Mesh; if (!me.isMesh) return; me.frustumCulled = false; for (const mt of ([] as THREE.Material[]).concat(me.material) as THREE.MeshStandardMaterial[]) { mt.metalness = Math.min(mt.metalness ?? 0, 0.5); mt.roughness = Math.min(mt.roughness ?? 0.6, 0.6); } });
  return g;
}
export class Mira {
  mesh = new THREE.Group(); ready = false; mode: 'native' | 'sword' = 'native';
  private fall = new THREE.Group(); private model?: THREE.Object3D; private nat?: THREE.AnimationMixer; private natActs: Record<string, THREE.AnimationAction> = {}; private natCur = '';
  private srcMix?: THREE.AnimationMixer; private srcClips: Record<string, THREE.AnimationClip> = {}; private srcCur?: THREE.AnimationAction; private rt?: Retarget;
  private holder = new THREE.Group(); private swordOn = false; private yaw = 0; private then = '';
  constructor(scene: THREE.Scene, base = 'models/') {
    this.mesh.add(this.fall); this.mesh.visible = false; scene.add(this.mesh); this.holder.matrixAutoUpdate = false; this.holder.visible = false;
    const L = (u: string) => new Promise<any>((res, rej) => new GLTFLoader().load(base + u, res, undefined, rej));
    Promise.all([L('sakura_recolored.glb'), L('sword_anims.glb'), L('stylized_sword.glb')]).then(([mira, anims, sw]) => {
      const m = mira.scene as THREE.Object3D; m.rotation.y = Math.PI / 2; m.scale.setScalar(SCALE); this.fall.add(m); this.model = m;     // +z (model front) -> +x (game forward)
      m.traverse(o => { const me = o as THREE.Mesh; if (!me.isMesh) return; me.frustumCulled = false; for (const mt of ([] as THREE.Material[]).concat(me.material) as THREE.MeshStandardMaterial[]) { mt.metalness = 0; mt.roughness = 0.8; } });
      this.nat = new THREE.AnimationMixer(m); for (const c of mira.animations as THREE.AnimationClip[]) this.natActs[c.name] = this.nat.clipAction(c);
      // the mannequin skeleton lives next to her (never drawn: it has no meshes); both are in rest pose now, which is what Retarget needs
      const srcRoot = anims.scene as THREE.Object3D; this.fall.add(srcRoot); srcRoot.visible = false; this.fall.updateMatrixWorld(true);
      this.rt = new Retarget(m, srcRoot); this.srcMix = new THREE.AnimationMixer(srcRoot); for (const c of anims.animations as THREE.AnimationClip[]) this.srcClips[c.name] = c;
      this.srcMix.addEventListener('finished', () => { if (this.then) { const n = this.then as SwordClip; this.then = ''; this.playSword(n, { loop: n === 'swordIdle', then: n.startsWith('recovery') ? 'swordIdle' : undefined }); } });
      this.holder.add(buildSword(sw.scene as THREE.Object3D));
      m.add(this.holder); this.ready = true; this.play('idle');
    }).catch(e => console.warn('mira3d: could not load', e));
  }
  /** Mira's own clips: idle, walk, run, wave */
  play(name: string, loop = true) {
    this.mode = 'native'; this.srcCur?.fadeOut(0.1); this.srcCur = undefined; this.setSword(false);
    const a = this.natActs[name]; if (!a) return; if (this.natCur !== name) { this.natActs[this.natCur]?.fadeOut(0.2); a.reset().fadeIn(0.2).play(); this.natCur = name; }
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = !loop;
  }
  /** The sword clips (retargeted). `then` = clip to play automatically when this one ends. */
  playSword(name: SwordClip, o: { loop?: boolean; then?: SwordClip; fade?: number } = {}) {
    const c = this.srcClips[name]; if (!c || !this.srcMix) return; const fade = o.fade ?? 0.15;
    if (this.mode === 'native') { this.natActs[this.natCur]?.stop(); this.natCur = ''; }
    this.mode = 'sword'; this.setSword(true); this.then = o.then ?? '';
    const a = this.srcMix.clipAction(c); a.reset().setLoop(o.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = !o.loop; a.fadeIn(fade).play(); if (this.srcCur && this.srcCur !== a) this.srcCur.fadeOut(fade); this.srcCur = a;
  }
  duration(name: SwordClip) { return this.srcClips[name]?.duration ?? 1; }
  setSword(on: boolean) { this.swordOn = on; this.holder.visible = on; }
  appear(v = true) { this.mesh.visible = v; }
  update(dt: number) {
    if (!this.ready) return;
    if (this.mode === 'sword' && this.rt && this.srcMix) {
      this.srcMix.update(dt); this.rt.apply();
      if (this.swordOn) { const F = this.holder.matrix; this.rt.handFrame('r', GRIP, F); F.multiply(BASIS); this.holder.matrixWorldNeedsUpdate = true; }
    } else this.nat?.update(dt);
  }
  set(x: number, y: number, z: number, face: number) { this.mesh.position.set(x, y, z); this.yaw += ((face > 0 ? 0 : Math.PI) - this.yaw) * 0.25; this.mesh.rotation.y = this.yaw; }
  /** where the sword tip is right now (world space) - for sparks on a slash */
  tip() { this.holder.updateWorldMatrix(true, false); return new THREE.Vector3(0, SWORD_LEN * (1 - GRIP_FRAC), 0).applyMatrix4(this.holder.matrixWorld); }
}

// ---- Playable Mira: same interface the Player uses for Vann's Hero3D (play / update / set / mesh), but her weapon is the sword ----
// Her own clips (idle, run) play natively. Jump = Vann's "air" pose and the sword swing = the mannequin's "slash" clip, both BAKED onto her skeleton at load time
// (retarget.ts), so they are plain clips and crossfade like any other. The sword is only drawn while she swings (it follows the baked "SwordGrip" node).
const SLASH_SPEED = 2.0;                                          // the slash clip is 1.5 s; played at 2x the swing takes 0.77 s, the blade crosses the front at ~0.23 s
export class MiraHero {
  mesh = new THREE.Group(); ready = false; aim = 0; hitDelay = 0.23; swingTime = 1.53 / SLASH_SPEED;      // hitDelay: seconds after attack() when the blade connects
  private fall = new THREE.Group(); private mixer?: THREE.AnimationMixer; private acts: Record<string, THREE.AnimationAction> = {}; private cur = ''; private want = 'idle'; private yaw = 0;
  private deadT = 0; private flash = 0; private atkT = 0; private grip = new THREE.Group(); private mats: { m: THREE.MeshStandardMaterial; e: THREE.Color }[] = [];
  constructor(scene: THREE.Scene, base = 'models/') {
    this.mesh.add(this.fall); scene.add(this.mesh); this.grip.name = 'SwordGrip'; this.grip.visible = false;
    const L = (u: string) => new Promise<any>((res, rej) => new GLTFLoader().load(base + u, res, undefined, rej));
    Promise.all([L('sakura_recolored.glb'), L('sword_anims.glb'), L('vann_anims.glb'), L('stylized_sword.glb')]).then(([mira, mannequin, vann, sw]) => {
      const m = mira.scene as THREE.Object3D; m.rotation.y = Math.PI / 2; m.scale.setScalar(SCALE); this.fall.add(m);
      m.traverse(o => { const me = o as THREE.Mesh; if (!me.isMesh) return; me.frustumCulled = false; for (const mt of ([] as THREE.Material[]).concat(me.material) as THREE.MeshStandardMaterial[]) { mt.metalness = 0; mt.roughness = 0.8; mt.side = THREE.DoubleSide; if (mt.emissive) this.mats.push({ m: mt, e: mt.emissive.clone() }); } });
      this.grip.add(buildSword(sw.scene as THREE.Object3D)); m.add(this.grip);
      const mq = mannequin.scene as THREE.Object3D, vn = vann.scene as THREE.Object3D; this.fall.add(mq, vn); mq.visible = vn.visible = false; this.fall.updateMatrixWorld(true);
      const rtM = new Retarget(m, mq, MANNEQUIN), rtV = new Retarget(m, vn, MIXAMO), mixM = new THREE.AnimationMixer(mq), mixV = new THREE.AnimationMixer(vn);     // both built while everyone is still in rest pose
      const F = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      const clips: THREE.AnimationClip[] = [...(mira.animations as THREE.AnimationClip[])];
      clips.push(bake(rtV, mixV, (vann.animations as THREE.AnimationClip[]).find(c => c.name === 'air')!, 'air'));
      clips.push(bake(rtM, mixM, (mannequin.animations as THREE.AnimationClip[]).find(c => c.name === 'slash')!, 'slash', 30, push => { rtM.handFrame('r', GRIP, F); F.multiply(BASIS).decompose(p, q, sc); push('SwordGrip', p, q); }));
      rtM.reset(); mq.removeFromParent(); vn.removeFromParent();
      this.mixer = new THREE.AnimationMixer(m); for (const c of clips) this.acts[c.name] = this.mixer.clipAction(c);
      this.acts.slash.setLoop(THREE.LoopOnce, 1); this.acts.slash.clampWhenFinished = true; this.acts.slash.timeScale = SLASH_SPEED; if (this.acts.run) this.acts.run.timeScale = 1.3;
      this.ready = true; this.go('idle', 0);
    }).catch(e => console.warn('mira3d: could not load', e));
  }
  /** Player's clip names: idle / run / jump / shootAir / shootRun / shootStand / hurt / death. Only the locomotion matters here; attacking is attack(). */
  play(name: string, _loop = true) { this.want = name; if (name === 'death' && !this.deadT) this.deadT = 1e-4; if (name === 'hurt') this.flash = 0.25; }
  /** Swing the sword. */
  attack() {
    if (!this.ready || this.atkT > 0 || this.deadT) return; this.atkT = this.swingTime;
    if (this.cur !== 'slash') this.acts[this.cur]?.fadeOut(0.05); this.acts.slash.reset().fadeIn(0.05).play(); this.cur = 'slash';
  }
  get attacking() { return this.atkT > 0; }
  private go(name: string, fade = 0.12) {
    const a = this.acts[name]; if (!a || name === this.cur) return;
    a.reset().fadeIn(fade).play(); this.acts[this.cur]?.fadeOut(fade); this.cur = name;
  }
  update(dt: number) {
    if (!this.ready) return;
    if (this.atkT > 0) this.atkT -= dt;
    const w = this.want, loco = w === 'jump' || w === 'shootAir' ? 'air' : w === 'run' || w === 'shootRun' ? 'run' : 'idle';
    this.go(this.atkT > 0 ? 'slash' : loco, 0.12);
    this.grip.visible = this.cur === 'slash';
    this.mixer!.update(dt);
    if (this.deadT) { this.deadT += dt; const k = Math.min(1, this.deadT / 0.5); this.fall.rotation.z = k * Math.PI / 2; this.fall.position.y = 0.2 * k; this.mixer!.timeScale = 1 - k; }
    this.flash -= dt; const f = this.flash > 0; for (const { m, e } of this.mats) m.emissive.setRGB(f ? 0.9 : e.r, f ? 0.1 : e.g, f ? 0.1 : e.b);
  }
  set(x: number, y: number, z: number, face: number) { this.mesh.position.set(x, y, z); this.yaw += ((face > 0 ? 0 : Math.PI) - this.yaw) * 0.25; this.mesh.rotation.y = this.yaw; }
}
