import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/**
 * Rigged, animated people. Models are CC0 "Ultimate Modular Men/Women" by
 * Quaternius, converted by scripts/build-characters.mjs: one GLB per outfit
 * (mesh + skin) and one shared GLB of animation clips per body type.
 */

export type BodyType = 'm' | 'w';
export const MODELS = [
  'm-casual', 'm-hoodie', 'm-suit', 'm-worker', 'm-beach', 'm-farmer', 'm-adventurer',
  'w-casual', 'w-formal', 'w-suit', 'w-worker', 'w-adventurer',
] as const;
export type ModelId = (typeof MODELS)[number];

export interface HumanLook {
  model: ModelId;
  /** Skin tone (sRGB hex). */
  skin?: string;
  /** Hair, eyebrow and moustache colour. */
  hair?: string;
  /** Recolour named materials of the outfit, e.g. { Purple: '#2A9D8F' }. */
  tint?: Record<string, string>;
}

type State = 'idle' | 'walk' | 'run' | 'wave';
const CLIP: Record<State, string> = { idle: 'Idle', walk: 'Walk', run: 'Run', wave: 'Wave' };
/** Above this speed (m/s) we switch from walking to running. */
export const RUN_THRESHOLD = 3.4;
const HEIGHT: Record<BodyType, number> = { m: 1.74, w: 1.63 };
const SKIN_MATS = /^skin/i;
const HAIR_MATS = /hair|eyebrow|moustache|beard/i;
/** Outfits whose hair uses a generically named material. */
const EXTRA_HAIR: Partial<Record<ModelId, string[]>> = { 'w-formal': ['Gold'] };

interface BodyData {
  clips: THREE.AnimationClip[];
  /** Ground speed (m/s) at which the walk / run clips play without foot sliding, at scale 1. */
  walkSpeed: number;
  runSpeed: number;
}

const base = import.meta.env.BASE_URL;

export class HumanLibrary {
  private loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private models = new Map<ModelId, GLTF>();
  private bodies = new Map<BodyType, BodyData>();

  /** Loads the given outfits plus the clips they need. onProgress gets 0..1. */
  async preload(ids: Iterable<ModelId>, onProgress?: (f: number) => void) {
    const wanted = [...new Set(ids)].filter((id) => !this.models.has(id));
    const bodies = [...new Set(wanted.map(bodyOf))].filter((b) => !this.bodies.has(b));
    const total = wanted.length + bodies.length;
    let done = 0;
    const tick = () => onProgress?.(++done / total);

    const animJobs = bodies.map(async (b) => {
      const gltf = await this.loader.loadAsync(`${base}models/people/${b}-anims.glb`);
      tick();
      return [b, gltf] as const;
    });
    const modelJobs = wanted.map(async (id) => {
      const gltf = await this.loader.loadAsync(`${base}models/people/${id}.glb`);
      this.models.set(id, gltf);
      tick();
    });
    const anims = await Promise.all(animJobs);
    await Promise.all(modelJobs);
    for (const [b, gltf] of anims) {
      const sample = this.models.get(wanted.find((id) => bodyOf(id) === b)!)!;
      this.bodies.set(b, {
        clips: gltf.animations,
        walkSpeed: measureSpeed(sample, gltf.animations, 'Walk', 0.62, HEIGHT[b]),
        runSpeed: measureSpeed(sample, gltf.animations, 'Run', 0.38, HEIGHT[b]),
      });
    }
  }

  create(look: HumanLook): Human {
    const gltf = this.models.get(look.model);
    const body = this.bodies.get(bodyOf(look.model));
    if (!gltf || !body) throw new Error(`Model ${look.model} not preloaded`);
    return new Human(gltf, body, look);
  }
}

function bodyOf(id: ModelId): BodyType {
  return id.startsWith('w-') ? 'w' : 'm';
}

function fitScale(scene: THREE.Object3D, height: number) {
  const box = new THREE.Box3().setFromObject(scene);
  return height / Math.max(0.1, box.max.y - box.min.y);
}

/**
 * How fast the body travels for one play-through of a locomotion clip: during
 * stance the planted foot sweeps backwards relative to the hips by the same
 * distance the body moves, so speed = sweep / (stance fraction * duration).
 */
function measureSpeed(gltf: GLTF, clips: THREE.AnimationClip[], name: string, stance: number, height: number) {
  const clip = THREE.AnimationClip.findByName(clips, name);
  const fallback = name === 'Run' ? 5.5 : 1.6;
  if (!clip) return fallback;
  const scene = SkeletonUtils.clone(gltf.scene);
  const scale = fitScale(scene, height);
  const mixer = new THREE.AnimationMixer(scene);
  mixer.clipAction(clip).play();
  const foot = scene.getObjectByName('FootL') ?? scene.getObjectByName('Foot.L');
  if (!foot) return fallback;
  let min = Infinity;
  let max = -Infinity;
  const p = new THREE.Vector3();
  for (let i = 0; i <= 40; i++) {
    mixer.setTime((clip.duration * i) / 40);
    scene.updateMatrixWorld(true);
    foot.getWorldPosition(p);
    min = Math.min(min, p.z);
    max = Math.max(max, p.z);
  }
  const speed = ((max - min) * scale) / (stance * clip.duration);
  return Number.isFinite(speed) && speed > 0.3 ? speed : fallback;
}

/** One animated person. API mirrors what Player / Npc need: root, update(dt, speed), wave(). */
export class Human {
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private actions: Record<State, THREE.AnimationAction>;
  private state: State = 'idle';
  private waving = false;
  private body: BodyData;

  constructor(gltf: GLTF, body: BodyData, look: HumanLook) {
    this.body = body;
    const model = SkeletonUtils.clone(gltf.scene);
    const scale = fitScale(model, HEIGHT[bodyOf(look.model)]);
    model.scale.setScalar(scale);
    // Swap in per-person materials so tints don't leak between clones.
    const cache = new Map<THREE.Material, THREE.Material>();
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const src = mesh.material as THREE.MeshStandardMaterial;
      let mat = cache.get(src) as THREE.MeshStandardMaterial | undefined;
      if (!mat) {
        mat = src.clone();
        mat.roughness = 0.8;
        mat.metalness = 0;
        const n = src.name ?? '';
        if (look.skin && SKIN_MATS.test(n)) mat.color.set(look.skin);
        else if (look.hair && (HAIR_MATS.test(n) || EXTRA_HAIR[look.model]?.includes(n))) mat.color.set(look.hair);
        if (look.tint?.[n]) mat.color.set(look.tint[n]);
        cache.set(src, mat);
      }
      mesh.material = mat;
    });
    this.root.add(model);

    this.mixer = new THREE.AnimationMixer(model);
    const clip = (name: string) => {
      const c = THREE.AnimationClip.findByName(body.clips, name);
      if (!c) throw new Error(`Animation clip ${name} missing`);
      return c;
    };
    this.actions = Object.fromEntries(
      (Object.keys(CLIP) as State[]).map((s) => [s, this.mixer.clipAction(clip(CLIP[s]))]),
    ) as Record<State, THREE.AnimationAction>;
    const wave = this.actions.wave;
    wave.setLoop(THREE.LoopOnce, 1);
    wave.clampWhenFinished = true;
    this.mixer.addEventListener('finished', (e) => {
      if (e.action === wave) {
        this.waving = false;
        this.fadeTo('idle', 0.4);
      }
    });
    const idle = this.actions.idle;
    idle.play();
    idle.time = Math.random() * idle.getClip().duration; // people shouldn't breathe in sync
  }

  /** Name of the model's materials, for picking tints. */
  get materialNames() {
    const names = new Set<string>();
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) names.add(m.name);
    });
    return [...names];
  }

  private fadeTo(next: State, duration = 0.25) {
    if (next === this.state) return;
    const from = this.actions[this.state];
    const to = this.actions[next];
    to.reset();
    to.enabled = true;
    to.setEffectiveWeight(1);
    if (next === 'walk' || next === 'run') {
      // Keep feet in phase when switching between walk and run.
      const f = from.getClip().duration ? from.time / from.getClip().duration : 0;
      if (this.state === 'walk' || this.state === 'run') to.time = f * to.getClip().duration;
    }
    to.play();
    from.crossFadeTo(to, duration, false);
    this.state = next;
  }

  /** speed: ground speed in m/s. Picks the clip and matches its playback rate to the speed. */
  update(dt: number, speed: number) {
    if (!this.waving || speed > 0.2) {
      if (this.waving) this.waving = false;
      const want: State = speed < 0.2 ? 'idle' : speed < RUN_THRESHOLD ? 'walk' : 'run';
      this.fadeTo(want, want === 'idle' ? 0.3 : 0.2);
    }
    const s = this.scaleFactor;
    this.actions.walk.timeScale = THREE.MathUtils.clamp(speed / (this.body.walkSpeed * s), 0.5, 2.3);
    this.actions.run.timeScale = THREE.MathUtils.clamp(speed / (this.body.runSpeed * s), 0.6, 1.8);
    this.mixer.update(dt);
  }

  wave() {
    this.waving = true;
    this.fadeTo('wave', 0.25);
  }

  /** Root scale (characters can be scaled as a whole); clip speeds were measured at scale 1. */
  private get scaleFactor() {
    return this.root.scale.x;
  }

  /** Natural walking pace for this body, used by AI walkers. */
  get naturalWalkSpeed() {
    return this.body.walkSpeed;
  }
}
