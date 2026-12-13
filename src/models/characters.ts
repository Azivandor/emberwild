import * as THREE from 'three';
import { MODELS } from '../data';
import { cloneModel, gltf, prop } from '../engine/assets';
import { calmFaces } from './faces';
import { buildCreature } from './creatures';

/**
 * Animated characters built from glTF models (see data/models.json).
 * Game code asks for what a character is doing ('run', 'attack', ...) and the profile maps that to a clip name.
 */
export type Anim = 'idle' | 'walk' | 'run' | 'attack' | 'attack2' | 'cast' | 'jump' | 'hit' | 'death' | 'use' | 'slam' | 'talk' | 'cheer'
  | 'heavy' | 'heavy2' | 'stab' | 'slash' | 'shoot' | 'shoot1h' | 'punch' | 'graze' | 'ride';

const PROFILES: Record<string, Partial<Record<Anim, string>>> = {
  kaykit: {
    idle: 'Idle', walk: 'Walking_A', run: 'Running_A', attack: '1H_Melee_Attack_Chop', attack2: '1H_Melee_Attack_Slice_Diagonal',
    cast: 'Spellcast_Shoot', jump: 'Jump_Idle', hit: 'Hit_A', death: 'Death_A', use: 'Use_Item', talk: 'Interact', cheer: 'Cheer', slam: '2H_Melee_Attack_Chop',
    heavy: '2H_Melee_Attack_Chop', heavy2: '2H_Melee_Attack_Slice', stab: '1H_Melee_Attack_Stab', slash: '1H_Melee_Attack_Slice_Horizontal',
    shoot: '2H_Ranged_Shoot', shoot1h: '1H_Ranged_Shoot', punch: 'Unarmed_Melee_Attack_Punch_A', ride: 'Sit_Chair_Idle',
  },
  quaternius: { idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Weapon', attack2: 'Punch', jump: 'Jump', hit: 'HitReact', death: 'Death', slam: 'Jump', cheer: 'Yes' },
  flyer: { idle: 'Flying_Idle', walk: 'Flying_Idle', run: 'Fast_Flying', attack: 'Headbutt', attack2: 'Punch', jump: 'Fast_Flying', hit: 'HitReact', death: 'Death', slam: 'Punch', cheer: 'Yes' },
  /** Monsters built in code (creatures.ts): clips are named after the animations. */
  creature: { idle: 'idle', walk: 'walk', run: 'run', attack: 'attack', attack2: 'attack2', hit: 'hit', death: 'death', slam: 'slam' },
  animal: { idle: 'Idle', walk: 'Walk', run: 'Gallop', attack: 'Attack', attack2: 'Attack', jump: 'Gallop_Jump', hit: 'Idle_HitReact1', death: 'Death', graze: 'Eating' },
  /** Quaternius deer and stags: same rig as the wolf and horse, butting and kicking instead of biting. */
  deer: { idle: 'Idle', walk: 'Walk', run: 'Gallop', attack: 'Attack_Headbutt', attack2: 'Attack_Kick', jump: 'Gallop_Jump', hit: 'Idle_HitReact1', death: 'Death', graze: 'Eating' },
};
const ONCE: Anim[] = ['attack', 'attack2', 'cast', 'hit', 'death', 'use', 'slam', 'cheer', 'heavy', 'heavy2', 'stab', 'slash', 'shoot', 'shoot1h', 'punch'];

export interface PlayOptions { duration?: number; fade?: number; restart?: boolean }

export class Character {
  /** Position and rotate this. */
  readonly root = new THREE.Group();
  /** The scaled model inside root. */
  readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly clips = new Map<Anim, THREE.AnimationClip>();
  private readonly actions = new Map<Anim, THREE.AnimationAction>();
  private current: Anim | null = null;
  private readonly baseScale: number;
  private readonly speed: number;

  constructor(readonly key: string) {
    const def = MODELS[key];
    if (!def) throw new Error(`Unknown model "${key}"`);
    const made = def.proc ? buildCreature(def.proc, def.params) : null;
    this.model = made ? made.model : cloneModel(def.file!);
    this.baseScale = def.scale;
    this.speed = def.animSpeed ?? 1;
    this.model.scale.setScalar(def.scale);
    this.root.add(this.model);

    if (def.profile === 'kaykit') calmFaces(this.model);
    for (const name of def.hide ?? []) { const o = this.model.getObjectByName(name); if (o) o.visible = false; }
    if (def.tint || def.glow || def.opacity !== undefined) {
      const tint = new THREE.Color(def.tint ?? '#ffffff');
      this.model.traverse(o => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.color.multiply(tint);
        if (def.glow) { mat.emissive = new THREE.Color(def.glow); mat.emissiveIntensity = def.glowStrength ?? 0.6; }
        if (def.opacity !== undefined) { mat.transparent = true; mat.opacity = def.opacity; mat.depthWrite = false; m.castShadow = false; }
        m.material = mat;
      });
    }
    for (const [bone, propName] of Object.entries(def.attach ?? {})) {
      const b = this.model.getObjectByName(bone);
      if (!b) throw new Error(`Model "${key}" has no bone "${bone}" (three.js drops dots from names)`);
      b.add(prop(propName, 1));
    }
    if (def.crown) this.addCrown();

    this.mixer = new THREE.AnimationMixer(this.model);
    const all = made ? made.clips : gltf(def.clips ?? def.file!).animations;
    const names = { ...PROFILES[def.profile], ...(def.anims as Partial<Record<Anim, string>>) };
    for (const [anim, clipName] of Object.entries(names) as [Anim, string][]) {
      const clip = all.find(c => c.name === clipName);
      if (clip) this.clips.set(anim, clip);
    }
    this.play('idle');
  }

  private addCrown() {
    let head: THREE.Object3D | null = null;
    this.model.traverse(o => { if (!head && (o as THREE.Bone).isBone && /head/i.test(o.name)) head = o; });
    if (!head) return;
    const gold = new THREE.MeshStandardMaterial({ color: 0xe0b232, metalness: 0.8, roughness: 0.3 });
    const crown = new THREE.Group();
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 10, 1, true), gold); crown.add(band);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, s = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.26, 4), gold);
      s.position.set(Math.cos(a) * 0.42, 0.2, Math.sin(a) * 0.42); crown.add(s);
    }
    crown.position.y = 0.9;
    crown.scale.setScalar(1 / this.baseScale); // bone space is unscaled model space
    crown.traverse(o => { o.castShadow = true; });
    (head as THREE.Object3D).add(crown);
  }

  has(a: Anim): boolean { return this.clips.has(a); }
  get playing(): Anim | null { return this.current; }

  /** Switch animation. Looping clips keep playing; one-shot clips hold their last frame. Returns the clip's play time. */
  play(a: Anim, opts: PlayOptions = {}): number {
    const clip = this.clips.get(a) ?? (a === 'run' ? this.clips.get('walk') : ONCE.includes(a) ? this.clips.get('attack') : undefined);
    if (!clip) return 0;
    let action = this.actions.get(a);
    if (!action) { action = this.mixer.clipAction(clip); this.actions.set(a, action); }
    const timeScale = (opts.duration ? clip.duration / opts.duration : 1) * this.speed;
    if (this.current === a && !opts.restart) { action.timeScale = timeScale; return clip.duration / timeScale; }
    const once = ONCE.includes(a);
    action.reset();
    action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    action.clampWhenFinished = once;
    action.timeScale = timeScale;
    action.enabled = true;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    if (prev && prev !== action) action.crossFadeFrom(prev, opts.fade ?? 0.15, false);
    action.play();
    this.current = a;
    return clip.duration / timeScale;
  }

  /** Squash-and-stretch pop used when hit. k = 0 for none. */
  squash(k: number): void {
    const s = this.baseScale;
    this.model.scale.set(s * (1 + k), s / (1 + k), s * (1 + k));
  }

  update(dt: number): void { this.mixer.update(dt); }
}

/** Every model file a list of model keys needs, for preloading. */
export function modelFiles(keys: Iterable<string>): string[] {
  const files = new Set<string>();
  for (const k of keys) { const d = MODELS[k]; if (d.file) files.add(d.file); if (d.clips) files.add(d.clips); }
  return [...files];
}
