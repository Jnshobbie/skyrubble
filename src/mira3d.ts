import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Retarget, bake, MANNEQUIN, MIXAMO } from './retarget';
import { SlashFx, SKIN } from './slashfx';
import { fx } from './fx';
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
// Her own clips (idle, run) play natively. Jump = Vann's "air" pose; the sword attacks = the mannequin's slash / combo / heavy / dash clips. All of them are BAKED onto her skeleton
// at load time (retarget.ts), so they are plain clips and crossfade like any other. The sword is only drawn while she attacks (it follows the baked "SwordGrip" node).
// Attacks (see ATTACKS): tap = slash -> tap again = combo -> tap again = heavy finisher (then it starts over); run + attack = dash slash. Each swing spawns an arc effect (slashfx.ts)
// and "hits" that the Player turns into Bullets.slash (the actual damage), at the moments the blade crosses the front in the clip.
type Hit = { t: number; skin: number; a0: number; a1: number; size: number; n: number; reach: number; sx?: number; sy?: number; dy?: number; shake?: number };   // t = seconds into the ORIGINAL clip; n = damage; dy = effect height offset
const ATTACKS: Record<string, { clip: string; speed: number; hits: Hit[]; next?: string; lunge?: number }> = {
  slash: { clip: 'slash', speed: 2.0, next: 'combo', hits: [{ t: 0.43, skin: SKIN.purple, a0: 1.0, a1: -0.9, size: 0.22, n: 2, reach: 2.4 }] },
  combo: { clip: 'combo', speed: 1.8, next: 'heavy', hits: [
    { t: 0.22, skin: SKIN.ice, a0: -0.8, a1: 0.5, size: 0.2, n: 1, reach: 2.4, dy: -0.3 }, { t: 0.72, skin: SKIN.purple, a0: 0.5, a1: -0.7, size: 0.22, n: 2, reach: 2.6, dy: -0.2 },
    { t: 1.53, skin: SKIN.orange, a0: 1.4, a1: -0.5, size: 0.25, n: 2, reach: 2.6 }] },
  heavy: { clip: 'heavy', speed: 1.7, hits: [
    { t: 0.47, skin: SKIN.orange, a0: -0.7, a1: 0.6, size: 0.24, n: 2, reach: 3, dy: -0.3 }, { t: 1.13, skin: SKIN.purple, a0: 0.9, a1: -0.6, size: 0.24, n: 2, reach: 3 },
    { t: 1.78, skin: SKIN.orange, a0: -0.5, a1: 0.7, size: 0.27, n: 2, reach: 3.2, dy: -0.3 }, { t: 2.55, skin: SKIN.orange, a0: 1.5, a1: -0.6, size: 0.36, n: 4, reach: 3.6, shake: 0.5 }] },
  dash: { clip: 'dash', speed: 1.8, lunge: 9, hits: [{ t: 0.30, skin: SKIN.blueStreak, a0: 0.1, a1: -0.15, size: 0.3, sx: 1.4, sy: 0.5, n: 3, reach: 3.2, dy: -0.4 }] },
};
export class MiraHero {
  mesh = new THREE.Group(); ready = false; aim = 0;
  private fall = new THREE.Group(); private mixer?: THREE.AnimationMixer; private acts: Record<string, THREE.AnimationAction> = {}; private cur = ''; private want = 'idle'; private yaw = 0; private face = 1;
  private deadT = 0; private flash = 0; private grip = new THREE.Group(); private mats: { m: THREE.MeshStandardMaterial; e: THREE.Color }[] = [];
  private slashFx: SlashFx; private atk?: { name: string; t: number; fired: number; queued: boolean }; private chainNext = 'slash'; private idle = 9; private prev = false; private out: { n: number; reach: number; skin: number; shake?: number }[] = []; private k = 0;
  constructor(private scene: THREE.Scene, base = 'models/') {
    this.mesh.add(this.fall); scene.add(this.mesh); this.grip.name = 'SwordGrip'; this.grip.visible = false; this.slashFx = new SlashFx(scene, base);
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
      for (const [name, d] of Object.entries(ATTACKS)) clips.push(bake(rtM, mixM, (mannequin.animations as THREE.AnimationClip[]).find(c => c.name === d.clip)!, name, 30, push => { rtM.handFrame('r', GRIP, F); F.multiply(BASIS).decompose(p, q, sc); push('SwordGrip', p, q); }));
      rtM.reset(); mq.removeFromParent(); vn.removeFromParent();
      this.mixer = new THREE.AnimationMixer(m); for (const c of clips) this.acts[c.name] = this.mixer.clipAction(c);
      for (const [name, d] of Object.entries(ATTACKS)) { const a = this.acts[name]; a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.timeScale = d.speed; }
      if (this.acts.run) this.acts.run.timeScale = 1.3;
      this.ready = true; this.go('idle', 0);
    }).catch(e => console.warn('mira3d: could not load', e));
  }
  /** Player's clip names: idle / run / jump / shootAir / shootRun / shootStand / hurt / death. Only the locomotion matters here; attacking is drive(). */
  play(name: string, _loop = true) { this.want = name; if (name === 'death' && !this.deadT) this.deadT = 1e-4; if (name === 'hurt') this.flash = 0.25; }
  get attacking() { return !!this.atk; }
  /** forward speed while lunging (dash slash), else 0 */
  get lunge() { const a = this.atk; return a && ATTACKS[a.name].lunge && a.t < 0.35 ? ATTACKS[a.name].lunge! : 0; }
  /** A sword hit landed on something at (x, y): a pair of crossing glowing arcs on it + sparks (called by Player for every hit that connected). */
  impact(x: number, y: number, dir: number, skin: number) {
    const big = skin === SKIN.orange, a = this.k++ % 2 ? 0.95 : -0.95, col = skin === SKIN.orange ? new THREE.Color(3, 1.5, 0.3) : skin === SKIN.ice || skin === SKIN.blueStreak ? new THREE.Color(0.6, 1.6, 3) : new THREE.Color(2.4, 0.7, 3);
    this.slashFx.spawn(skin, x, y, dir, { a0: a, a1: -a * 0.45, size: big ? 0.2 : 0.16, life: 0.24, z: 0.9, power: 1.8 });
    fx.burst(x, y, col, big ? 16 : 10, 5.5, 2, 9, 0.45);
  }
  /** The damage events of this frame: Player turns each into Bullets.slash (n hits, reach tiles). */
  takeHits() { const o = this.out; this.out = []; return o; }
  private dur(name: string) { return (this.acts[name]?.getClip().duration ?? 1) / ATTACKS[name].speed; }
  private start(name: string) {
    this.atk = { name, t: 0, fired: 0, queued: false }; const a = this.acts[name]; if (this.cur !== name) this.acts[this.cur]?.fadeOut(0.06); a.reset().fadeIn(0.06).play(); this.cur = name;
  }
  /** Call once per frame with the attack button state. Chain: slash -> combo -> heavy; tap again while swinging (or keep it held) to continue; run + attack = dash. */
  drive(dt: number, fire: boolean, ground: boolean, fast: boolean) {
    const press = fire && !this.prev; this.prev = fire; if (!this.ready || this.deadT) return;
    const a = this.atk;
    if (a) { if (fire && (press || a.t > this.dur(a.name) * 0.6) && a.t > this.dur(a.name) * 0.25 && ATTACKS[a.name].next && ground) a.queued = true; return; }
    this.idle += dt; if (!fire) return;
    this.start(!ground ? 'slash' : fast ? 'dash' : this.idle < 0.5 ? this.chainNext : 'slash');
  }
  private go(name: string, fade = 0.12) {
    const a = this.acts[name]; if (!a || name === this.cur) return;
    a.reset().fadeIn(fade).play(); this.acts[this.cur]?.fadeOut(fade); this.cur = name;
  }
  update(dt: number) {
    if (!this.ready) return;
    const p = this.mesh.position;
    const a = this.atk;
    if (a) {
      a.t += dt; const d = ATTACKS[a.name];
      while (a.fired < d.hits.length && a.t >= d.hits[a.fired].t / d.speed) {                       // the blade crosses the front: arc effect + damage
        const h = d.hits[a.fired++]; this.out.push({ n: h.n, reach: h.reach, skin: h.skin, shake: h.shake });      // the arc effect is NOT drawn here: it appears on whatever the hit lands on (impact())
      }
      if (a.t >= this.dur(a.name)) { this.atk = undefined; this.idle = 0; this.chainNext = d.next ?? 'slash'; if (a.queued) this.start(this.chainNext); }   // not queued: a tap within 0.5 s still continues the chain
    }
    const w = this.want, loco = w === 'jump' || w === 'shootAir' ? 'air' : w === 'run' || w === 'shootRun' ? 'run' : 'idle';
    if (!this.atk) this.go(loco, 0.12);
    this.grip.visible = !!this.atk || (this.cur in ATTACKS);
    this.mixer!.update(dt); this.slashFx.update(dt);
    if (this.deadT) { this.deadT += dt; const k = Math.min(1, this.deadT / 0.5); this.fall.rotation.z = k * Math.PI / 2; this.fall.position.y = 0.2 * k; this.mixer!.timeScale = 1 - k; }
    this.flash -= dt; const f = this.flash > 0; for (const { m, e } of this.mats) m.emissive.setRGB(f ? 0.9 : e.r, f ? 0.1 : e.g, f ? 0.1 : e.b);
  }
  set(x: number, y: number, z: number, face: number) { this.face = face >= 0 ? 1 : -1; this.mesh.position.set(x, y, z); this.yaw += ((face > 0 ? 0 : Math.PI) - this.yaw) * 0.25; this.mesh.rotation.y = this.yaw; }
}
