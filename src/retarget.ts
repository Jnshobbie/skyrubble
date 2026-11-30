import * as THREE from 'three';
// Retarget animation clips from one skeleton (the "source": the Unreal-style mannequin the sword clips were made on, or Vann's Mixamo rig) onto another ("dest": Mira / Sakura),
// when the two have different bone names, proportions and rest poses (mannequin = A-pose, Sakura = T-pose).
// Method: every frame the dest is put back in its rest pose, then each limb / spine bone is AIMED along the same direction the matching source bone points
// (so arm length and rest pose don't matter), while hips, head and feet copy the source's rotation relative to its own rest pose.
// bake() runs a clip through this once and records it as an ordinary AnimationClip for the dest, so the game just plays it like any other clip.
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
/** the three.js loader strips '.', ':' ... from node names ("shoulder.L" -> "shoulderL", "mixamorig:Hips" -> "mixamorigHips") */
export const clean = (n: string) => n.replace(/[\s\[\]\.:\/]/g, '');
export const find = (root: THREE.Object3D, name: string) => (root.getObjectByName(name) ?? root.getObjectByName(clean(name))) as THREE.Object3D | undefined;
/** rotate `bone` (smallest rotation) so that the direction bone -> child points along `dirWorld`; children follow */
function aim(bone: THREE.Object3D, child: THREE.Object3D, dirWorld: THREE.Vector3) {
  bone.updateWorldMatrix(true, true);
  v1.setFromMatrixPosition(bone.matrixWorld); v2.setFromMatrixPosition(child.matrixWorld); v2.sub(v1).normalize();
  q1.setFromUnitVectors(v2, dirWorld); bone.getWorldQuaternion(q2); q1.multiply(q2);                 // wanted world rotation
  bone.parent!.getWorldQuaternion(q3); q3.invert().multiply(q1); bone.quaternion.copy(q3); bone.updateMatrixWorld(true);
}
/** give `bone` the world rotation `qWorld` */
function setWorldQ(bone: THREE.Object3D, qWorld: THREE.Quaternion) { bone.parent!.getWorldQuaternion(q3); bone.quaternion.copy(q3.invert().multiply(qWorld)); bone.updateMatrixWorld(true); }
/** Bone names of a SOURCE skeleton. [a, b] = a bone and the child it points at. */
export interface Limb { shoulder: [string, string]; upperArm: [string, string]; lowerArm: [string, string]; hand: string; upperLeg: [string, string]; lowerLeg: [string, string]; foot: string }
export interface SrcNames { hips: string; spine: [string, string]; chest: [string, string]; neck: [string, string]; head: string; limb: (side: 'l' | 'r') => Limb }
export const MANNEQUIN: SrcNames = {
  hips: 'pelvis', spine: ['spine_01', 'spine_03'], chest: ['spine_03', 'neck_01'], neck: ['neck_01', 'Head'], head: 'Head',
  limb: s => ({ shoulder: [`clavicle_${s}`, `upperarm_${s}`], upperArm: [`upperarm_${s}`, `lowerarm_${s}`], lowerArm: [`lowerarm_${s}`, `hand_${s}`], hand: `hand_${s}`,
    upperLeg: [`thigh_${s}`, `calf_${s}`], lowerLeg: [`calf_${s}`, `foot_${s}`], foot: `foot_${s}` }),
};
export const MIXAMO: SrcNames = {                                  // Vann
  hips: 'mixamorigHips', spine: ['mixamorigSpine', 'mixamorigSpine2'], chest: ['mixamorigSpine2', 'mixamorigNeck'], neck: ['mixamorigNeck', 'mixamorigHead'], head: 'mixamorigHead',
  limb: s => { const S = s === 'l' ? 'Left' : 'Right', m = (n: string) => `mixamorig${S}${n}`; return { shoulder: [m('Shoulder'), m('Arm')], upperArm: [m('Arm'), m('ForeArm')], lowerArm: [m('ForeArm'), m('Hand')], hand: m('Hand'),
    upperLeg: [m('UpLeg'), m('Leg')], lowerLeg: [m('Leg'), m('Foot')], foot: m('Foot') }; },
};
type Link = { dst: THREE.Object3D; dstChild: THREE.Object3D; src: THREE.Object3D; srcChild: THREE.Object3D };
type Copy = { dst: THREE.Object3D; src: THREE.Object3D; srcRest: THREE.Quaternion; dstRest: THREE.Quaternion };   // rotations in each model's own root space
export class Retarget {
  private links: Link[] = []; private copies: Copy[] = []; private hands: { hand: THREE.Object3D; fore: THREE.Object3D; rel: THREE.Quaternion }[] = [];
  private dstHips: THREE.Object3D; private srcHips: THREE.Object3D; private dstRestP = new THREE.Vector3(); private srcRestP = new THREE.Vector3(); private hipsRestQ = new THREE.Quaternion(); private srcHipsRestQ = new THREE.Quaternion();
  private rest = new Map<THREE.Object3D, { p: THREE.Vector3; q: THREE.Quaternion }>(); private ratio = 1; rootMotion = false; private feet: THREE.Object3D[] = []; private footY = 0; grounded = true;   // grounded: the lowest foot always rests on the floor
  /** call with BOTH skeletons in their rest pose (before any mixer has run) */
  constructor(private dstRoot: THREE.Object3D, private srcRoot: THREE.Object3D, private names: SrcNames = MANNEQUIN) {
    dstRoot.updateMatrixWorld(true); srcRoot.updateMatrixWorld(true);
    const D = (n: string) => { const o = find(dstRoot, n); if (!o) throw new Error('retarget: dest bone missing ' + n); return o; }, S = (n: string) => { const o = find(srcRoot, n); if (!o) throw new Error('retarget: source bone missing ' + n); return o; };
    const link = (a: string, b: string, [c, d]: [string, string]) => this.links.push({ dst: D(a), dstChild: D(b), src: S(c), srcChild: S(d) });
    link('spine', 'chest', names.spine); link('chest', 'neck', names.chest); link('neck', 'head', names.neck);
    this.copies.push({ dst: D('head'), src: S(names.head), srcRest: this.rootQ(srcRoot, S(names.head)), dstRest: this.rootQ(dstRoot, D('head')) });
    for (const side of ['L', 'R'] as const) {
      const n = names.limb(side.toLowerCase() as 'l' | 'r');
      link(`shoulder.${side}`, `upperArm.${side}`, n.shoulder); link(`upperArm.${side}`, `lowerArm.${side}`, n.upperArm); link(`lowerArm.${side}`, `hand.${side}`, n.lowerArm);
      link(`upperLeg.${side}`, `lowerLeg.${side}`, n.upperLeg); link(`lowerLeg.${side}`, `foot.${side}`, n.lowerLeg);
      this.copies.push({ dst: D(`foot.${side}`), src: S(n.foot), srcRest: this.rootQ(srcRoot, S(n.foot)), dstRest: this.rootQ(dstRoot, D(`foot.${side}`)) });
      const hand = D(`hand.${side}`), fore = D(`lowerArm.${side}`); this.hands.push({ hand, fore, rel: this.rootQ(dstRoot, fore).invert().multiply(this.rootQ(dstRoot, hand)) });
    }
    this.dstHips = D('hips'); this.srcHips = S(names.hips);
    this.hipsRestQ.copy(this.rootQ(dstRoot, this.dstHips)); this.srcHipsRestQ.copy(this.rootQ(srcRoot, this.srcHips));
    this.dstRestP.copy(this.rootP(dstRoot, this.dstHips)); this.srcRestP.copy(this.rootP(srcRoot, this.srcHips)); this.ratio = this.dstRestP.y / this.srcRestP.y;
    this.feet = [D('foot.L'), D('foot.R')]; this.footY = Math.min(...this.feet.map(f => this.rootP(dstRoot, f).y));
    const keep = [this.dstHips, ...this.links.map(l => l.dst), ...this.copies.map(c => c.dst), ...this.hands.map(h => h.hand)];
    for (const b of keep) this.rest.set(b, { p: b.position.clone(), q: b.quaternion.clone() });
  }
  private rootQ(root: THREE.Object3D, o: THREE.Object3D) { root.getWorldQuaternion(q1); o.getWorldQuaternion(q2); return q1.clone().invert().multiply(q2); }
  private rootP(root: THREE.Object3D, o: THREE.Object3D) { return root.worldToLocal(o.getWorldPosition(new THREE.Vector3())); }
  /** put the dest back in its rest pose */
  reset() { for (const [b, r] of this.rest) { b.position.copy(r.p); b.quaternion.copy(r.q); } this.dstRoot.updateMatrixWorld(true); }
  /** every dest bone this retarget drives (hips first) */
  bones() { return [...this.rest.keys()]; }
  /** Pose the dest from the source's CURRENT pose (run the source's mixer first). */
  apply() {
    const dst = this.dstRoot, src = this.srcRoot; src.updateMatrixWorld(true);
    for (const [b, r] of this.rest) { b.position.copy(r.p); b.quaternion.copy(r.q); }            // back to rest: no drift
    dst.updateMatrixWorld(true);
    const sQ = new THREE.Quaternion(), dQ = new THREE.Quaternion(); src.getWorldQuaternion(sQ); dst.getWorldQuaternion(dQ); const sQi = sQ.clone().invert();
    // hips: rotation relative to rest + height (scaled to the dest's leg length); sideways / forward movement only when rootMotion is on
    const delta = this.rootQ(src, this.srcHips).multiply(this.srcHipsRestQ.clone().invert());
    setWorldQ(this.dstHips, dQ.clone().multiply(delta.multiply(this.hipsRestQ)));
    const sp = this.rootP(src, this.srcHips), p = this.dstRestP.clone();
    p.y += (sp.y - this.srcRestP.y) * this.ratio; if (this.rootMotion) { p.x += (sp.x - this.srcRestP.x) * this.ratio; p.z += (sp.z - this.srcRestP.z) * this.ratio; }
    this.dstHips.position.copy(this.dstHips.parent!.worldToLocal(dst.localToWorld(p))); this.dstHips.updateMatrixWorld(true);
    // aimed bones (parents before children)
    for (const l of this.links) {
      const a = l.src.getWorldPosition(new THREE.Vector3()), b = l.srcChild.getWorldPosition(new THREE.Vector3());   // (own vectors: aim() reuses the shared temporaries)
      const dir = b.sub(a).applyQuaternion(sQi).normalize().applyQuaternion(dQ); aim(l.dst, l.dstChild, dir);
    }
    for (const h of this.hands) { h.fore.getWorldQuaternion(q1); setWorldQ(h.hand, q1.clone().multiply(h.rel)); }
    for (const c of this.copies) { const d = this.rootQ(src, c.src).multiply(c.srcRest.clone().invert()); setWorldQ(c.dst, dQ.clone().multiply(d.multiply(c.dstRest))); }
    dst.updateMatrixWorld(true);
    if (this.grounded) {                                                               // legs keep their directions but have other lengths: slide the whole body so the lowest foot is on the floor
      const low = Math.min(...this.feet.map(f => this.rootP(dst, f).y)), w0 = dst.localToWorld(new THREE.Vector3()), w1 = dst.localToWorld(new THREE.Vector3(0, this.footY - low, 0));
      const hw = this.dstHips.getWorldPosition(new THREE.Vector3()).add(w1.sub(w0)); this.dstHips.position.copy(this.dstHips.parent!.worldToLocal(hw)); dst.updateMatrixWorld(true);
    }
  }
  /** Source hand frame expressed in the DEST root's space: where the sword goes and how it is turned. `grip` = grip centre in the source hand's local space. */
  handFrame(side: 'l' | 'r', grip: THREE.Vector3, out: THREE.Matrix4) {
    const hs = find(this.srcRoot, this.names.limb(side).hand)!, hd = find(this.dstRoot, `hand.${side.toUpperCase()}`)!;
    const rq = this.rootQ(this.srcRoot, hs), pos = this.rootP(this.dstRoot, hd).add(grip.clone().multiplyScalar(this.ratio).applyQuaternion(rq));
    return out.compose(pos, rq, new THREE.Vector3(1, 1, 1));
  }
  get legRatio() { return this.ratio; }
}
/** Run `clip` (it must belong to the source skeleton `mixer` drives) through `rt` frame by frame and record the result as an ordinary clip for the dest:
 *  a quaternion track per driven bone + the hips position. `extra(push)` can record more nodes (e.g. the sword grip) at every frame. */
export function bake(rt: Retarget, mixer: THREE.AnimationMixer, clip: THREE.AnimationClip, name: string, fps = 30,
  extra?: (push: (node: string, p: THREE.Vector3, q: THREE.Quaternion) => void) => void): THREE.AnimationClip {
  const bones = rt.bones(), n = Math.max(2, Math.round(clip.duration * fps) + 1), times: number[] = [], qs = bones.map(() => [] as number[]), hp: number[] = [];
  const extras = new Map<string, { t: number[]; p: number[]; q: number[] }>(); const act = mixer.clipAction(clip); act.play();
  for (let i = 0; i < n; i++) {
    const t = Math.min(clip.duration, i / fps); act.time = t; mixer.update(0); rt.apply(); times.push(t);
    bones.forEach((b, k) => qs[k].push(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w)); hp.push(bones[0].position.x, bones[0].position.y, bones[0].position.z);
    extra?.((node, p, q) => { let e = extras.get(node); if (!e) extras.set(node, e = { t: [], p: [], q: [] }); e.t.push(t); e.p.push(p.x, p.y, p.z); e.q.push(q.x, q.y, q.z, q.w); });
  }
  act.stop(); mixer.uncacheClip(clip);
  const tracks: THREE.KeyframeTrack[] = bones.map((b, k) => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, qs[k]));
  tracks.push(new THREE.VectorKeyframeTrack(`${bones[0].name}.position`, times, hp));
  for (const [node, e] of extras) { tracks.push(new THREE.VectorKeyframeTrack(`${node}.position`, e.t, e.p), new THREE.QuaternionKeyframeTrack(`${node}.quaternion`, e.t, e.q)); }
  return new THREE.AnimationClip(name, clip.duration, tracks);
}
