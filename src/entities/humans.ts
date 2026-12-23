import * as THREE from 'three';
import { look, vanakkam } from './gestures';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/**
 * The city's people: photographed faces and clothes from the Microsoft Rocketbox library (MIT), toned and dressed for Chennai by
 * scripts/people/build_cast.py. Each GLB holds a full-detail mesh and a light one for the distance; men and women each share one
 * file of recorded motion.
 */
export const MODELS = [
  'm-hero', 'm-office', 'm-shirt', 'm-tee', 'm-checks', 'm-cap', 'm-kurta', 'm-polo', 'm-veshti', 'm-lungi', 'm-black',
  'w-saree', 'w-saree2', 'w-kurti', 'w-kurti2', 'w-hijab', 'w-abaya', 'w-tee', 'w-shirt',
] as const;
export type ModelId = (typeof MODELS)[number];

/** Height against the library's 1.81 m men and 1.74 m women: people here are a little shorter, and not all the same. */
const SIZE: Record<ModelId, number> = {
  'm-hero': 0.98, 'm-office': 0.955, 'm-shirt': 0.935, 'm-tee': 0.965, 'm-checks': 0.95, 'm-cap': 0.93, 'm-kurta': 0.96, 'm-polo': 0.94, 'm-veshti': 0.925, 'm-lungi': 0.92, 'm-black': 0.97,
  'w-saree': 0.915, 'w-saree2': 0.935, 'w-kurti': 0.93, 'w-kurti2': 0.915, 'w-hijab': 0.93, 'w-abaya': 0.92, 'w-tee': 0.95, 'w-shirt': 0.94,
};

export interface HumanLook {
  model: ModelId;
  /** Dye for the upper garment, or the saree. Prints and gold borders keep their colour. */
  top?: string;
  /** Dye for the dupatta, or the blouse of a saree. */
  bottom?: string;
  /** Multiplies the skin: '#ffffff' leaves it as made. */
  skin?: string;
}

/** How someone walks when nobody is steering them. */
export type Gait = 'Walk' | 'Phone' | 'Pockets';

/** What someone standing or sitting is doing. */
export type Mood = 'Idle' | 'Look' | 'Talk' | 'Talk2' | 'Listen' | 'Laugh' | 'Text' | 'Call' | 'Sit' | 'Drink' | 'Squat' | 'Read';

/** Ground covered by one full cycle (two steps) of each recorded clip in metres, and the pace it was recorded at in m/s; build_cast.py prints them. */
const STRIDES = {
  m: { Walk: 1.496, Phone: 1.204, Pockets: 1.086, Run: 2.357 },
  w: { Walk: 1.597, Phone: 1.457, Pockets: 1.297, Run: 2.631 },
} as const;
const PACES = {
  m: { Walk: 1.402, Phone: 0.821, Pockets: 0.693, Run: 3.075 },
  w: { Walk: 1.295, Phone: 1.214, Pockets: 0.926, Run: 3.157 },
} as const;
/** Speeds between which a walk turns into a run. */
const RUN_FROM = 2.0;
const RUN_FULL = 2.9;
/** Beyond this the light mesh is indistinguishable. */
const NEAR = 13;

const base = import.meta.env.BASE_URL;

export class HumanLibrary {
  private loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private models = new Map<ModelId, GLTF>();
  private motion = new Map<string, Promise<THREE.AnimationClip[]>>();
  private clips: Record<string, THREE.AnimationClip[]> = {};

  has(id: ModelId) {
    return this.models.has(id);
  }

  /** Loads the given people. onProgress gets 0..1. */
  async preload(ids: Iterable<ModelId>, onProgress?: (f: number) => void) {
    const wanted = [...new Set(ids)].filter((id) => !this.models.has(id));
    let done = 0;
    await Promise.all(
      wanted.map(async (id) => {
        const sex = id[0];
        if (!this.motion.has(sex)) this.motion.set(sex, this.loader.loadAsync(`${base}models/people/motion-${sex}.glb`).then((g) => g.animations));
        const [gltf, clips] = await Promise.all([this.loader.loadAsync(`${base}models/people/${id}.glb`), this.motion.get(sex)!]);
        this.clips[sex] = clips;
        gltf.scene.traverse((o) => {
          const map = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.map;
          if (map) map.anisotropy = 4;
        });
        this.models.set(id, gltf);
        onProgress?.(++done / wanted.length);
      }),
    );
  }

  create(look: HumanLook): Human {
    const gltf = this.models.get(look.model);
    if (!gltf) throw new Error(`Model ${look.model} not preloaded`);
    return new Human(gltf, look, this.clips[look.model[0]]);
  }
}

/** The model's second texture is a dye mask: red = first colour, green = second, blue = skin. White vertices are eyes. */
function dyed(src: THREE.MeshStandardMaterial, look: HumanLook) {
  const mat = src.clone();
  mat.metalness = 0;
  if (src.name === 'hair') {
    mat.alphaTest = 0.35;
    mat.transparent = false;
    mat.depthWrite = true;
    mat.alphaToCoverage = true;
    mat.side = THREE.DoubleSide;
    mat.roughness = 0.82;
    mat.envMapIntensity = 0.4;
    mat.vertexColors = false;
    return mat;
  }
  const mask = src.roughnessMap;
  mat.roughnessMap = mat.metalnessMap = null;
  mat.roughness = 1;
  mat.side = THREE.DoubleSide; // skirts and sleeves are open cloth
  mat.vertexColors = true;
  mat.envMapIntensity = 0.9;
  mat.normalScale.set(0.9, 0.9);
  const uniforms = {
    dyeMask: { value: mask },
    dyeTop: { value: new THREE.Color(look.top ?? '#d8d4ca') },
    dyeBottom: { value: new THREE.Color(look.bottom ?? '#8d8478') },
    dyeSkin: { value: new THREE.Color(look.skin ?? '#ffffff') },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D dyeMask;\nuniform vec3 dyeTop;\nuniform vec3 dyeBottom;\nuniform vec3 dyeSkin;\nvec3 kind;\nfloat wet;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        kind = texture2D(dyeMask, vMapUv).rgb;
        wet = step(0.9, min(vColor.r, min(vColor.g, vColor.b)));
        // Cloth was washed to a mid grey (0.72 on screen, 0.48 in light): undo that, then dye.
        diffuseColor.rgb *= mix(vec3(1.0), dyeTop * 2.0, kind.r) * mix(vec3(1.0), dyeBottom * 2.0, kind.g);
        diffuseColor.rgb *= mix(vec3(1.0), dyeSkin, kind.b);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(0.88, 0.52, kind.b), 0.08, wet);')
      // Light bleeds through skin: the edge of a shadow glows red instead of going grey.
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          float nl = dot(normal, directionalLights[0].direction);
          float bleed = smoothstep(-0.35, 0.05, nl) * smoothstep(0.5, 0.0, nl);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.28, 0.16) * directionalLights[0].color * bleed * 0.045 * kind.b;
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.06, 0.99, 0.95), kind.b);
        }
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'dyed-person';
  return mat;
}

export type BoneName =
  | 'pelvis' | 'spine_01' | 'spine_02' | 'spine_03' | 'neck_01' | 'head'
  | `${'clavicle' | 'upperarm' | 'lowerarm' | 'hand' | 'thigh' | 'calf' | 'foot' | 'ball'}_${'l' | 'r'}`;

/** One animated person: root, update(dt, speed), wave(). */
export class Human {
  readonly root = new THREE.Group();
  /** Height of the model in metres. */
  readonly height: number;
  /** Runs after the clips each frame; `Drive` uses it to pose limbs. */
  pose?: (human: Human) => void;
  gait: Gait = 'Walk';
  private mixer: THREE.AnimationMixer;
  private act: Record<'Wave' | 'Run' | Gait, THREE.AnimationAction>;
  /** Moods played so far, with their present share. */
  private moods = new Map<Mood, { a: THREE.AnimationAction; w: number }>();
  /** What they do while standing still. */
  mood: Mood = 'Idle';
  /** 0..1: talking, moves the mouth. */
  speaking = 0;
  private voice = Math.random() * 100;
  private stride: Record<Gait | 'Run', number>;
  private paces: Record<Gait | 'Run', number>;
  private size: number;
  private bones = new Map<string, THREE.Object3D>();
  private near: THREE.Object3D[] = [];
  private far: THREE.Object3D[] = [];
  /** Bones as the clips left them, before `pose` moved anything. */
  private clean = new Map<THREE.Object3D, { q: THREE.Quaternion; p: THREE.Vector3 }>();
  private phase = Math.random();
  /** Called as each foot comes down. */
  onStep?: (running: number) => void;
  /** Smoothed blend state: 0 standing .. 1 moving, and 0 walking .. 1 running. */
  private moving = 0;
  private running = 0;
  /** How long the steps are, 1 = as recorded. */
  private step = 1;
  private greeting = { left: 0, k: 0 };
  private gaze = { at: new THREE.Vector3(), left: 0, k: 0 };
  private nodding = 0;
  private waving = 0;
  private waveLeft = 0;
  /** The mesh with eyelids, and when they next close. */
  private lids?: THREE.SkinnedMesh;
  private blinkIn = 1 + Math.random() * 4;

  constructor(gltf: GLTF, look: HumanLook, private clips: THREE.AnimationClip[]) {
    const model = SkeletonUtils.clone(gltf.scene);
    const cache = new Map<THREE.Material, THREE.Material>();
    model.updateMatrixWorld(true);
    const skeletons: THREE.Skeleton[] = [];
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones.set(o.name, o);
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      // Meshes with the same bind pose ride one skeleton: fewer bone textures to upload each frame.
      // (Compressed meshes each have their own scale baked into the bind pose, so most differ.)
      const same = skeletons.find((s) => s.bones.length === mesh.skeleton.bones.length && s.boneInverses.every((m, i) => m.equals(mesh.skeleton.boneInverses[i])));
      if (same) mesh.bind(same, mesh.bindMatrix);
      else skeletons.push(mesh.skeleton);
      const src = mesh.material as THREE.MeshStandardMaterial;
      if (!cache.has(src)) cache.set(src, dyed(src, look));
      mesh.material = cache.get(src)!;
      mesh.castShadow = mesh.receiveShadow = true;
      // Skinned bounds are taken from the rest pose; a generous sphere keeps culling cheap and safe.
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.6).applyMatrix4(mesh.matrixWorld.clone().invert());
      const far = meshName(mesh).endsWith('_far');
      (far ? this.far : this.near).push(mesh);
      mesh.visible = !far;
      if (mesh.morphTargetInfluences?.length) this.lids = mesh;
    });
    this.size = SIZE[look.model];
    model.scale.setScalar(this.size);
    const sex = look.model[0] as 'm' | 'w';
    this.stride = STRIDES[sex];
    this.paces = PACES[sex];
    this.root.add(model);
    this.height = 1.7;
    const head = this.bones.get('head');
    if (head) {
      model.updateMatrixWorld(true);
      this.height = head.getWorldPosition(new THREE.Vector3()).y + 0.2;
      this.headRest.copy(head.matrixWorld);
    }

    this.mixer = new THREE.AnimationMixer(model);
    this.act = { Wave: this.action('Wave'), Run: this.action('Run'), Walk: this.action('Walk'), Phone: this.action('Phone'), Pockets: this.action('Pockets') };
    if (Math.random() < 0.3) this.mood = 'Look';
    for (const k of ['Walk', 'Run', 'Phone', 'Pockets'] as const) this.act[k].setEffectiveTimeScale(0); // driven by distance walked
    this.update(0, 0);
  }

  private action(name: string) {
    const clip = THREE.AnimationClip.findByName(this.clips, name) ?? THREE.AnimationClip.findByName(this.clips, 'Idle');
    const a = this.mixer.clipAction(clip!);
    a.play();
    a.setEffectiveWeight(0);
    return a;
  }

  private worn = new Map<string, THREE.Object3D>();
  /** The head bone standing at ease, in the person's own space. */
  private headRest = new THREE.Matrix4();

  /** Middles of the eyes, left (+x) then right, and how far forward the eyeballs reach; head at ease. */
  eyes() {
    const sum = [new THREE.Vector3(), new THREE.Vector3()];
    const n = [0, 0];
    let front = -Infinity;
    const head = this.bone('head');
    this.root.updateWorldMatrix(true, true);
    const v = new THREE.Vector3();
    for (const o of this.near) {
      const mesh = o as THREE.SkinnedMesh;
      const c = mesh.geometry.attributes.color;
      if (!c || (mesh.material as THREE.Material).name === 'hair') continue;
      mesh.skeleton.update();
      // From the skinned position now, back through the head bone, to where it sits when the head is level.
      const back = this.headRest.clone().multiply(head.matrixWorld.clone().invert()).multiply(mesh.matrixWorld);
      for (let i = 0; i < c.count; i++) {
        if (Math.min(c.getX(i), c.getY(i), c.getZ(i)) < 0.95) continue;
        mesh.getVertexPosition(i, v).applyMatrix4(back);
        const k = v.x > 0 ? 0 : 1;
        sum[k].add(v);
        n[k]++;
        front = Math.max(front, v.z);
      }
    }
    return { left: sum[0].divideScalar(n[0] || 1), right: sum[1].divideScalar(n[1] || 1), front };
  }

  /** Puts something on the head (helmet, sunglasses), or takes it off with null. `make` gets the head bone's position with the head level. */
  wear(what: string, make: ((head: THREE.Vector3, human: Human) => THREE.Object3D) | null) {
    this.worn.get(what)?.removeFromParent();
    this.worn.delete(what);
    if (make) {
      const head = this.bone('head');
      const o = make(new THREE.Vector3().setFromMatrixPosition(this.headRest), this);
      o.matrixAutoUpdate = false;
      o.matrix.copy(this.headRest).invert();
      head.add(o);
      this.worn.set(what, o);
    }
    const bare = !this.worn.has('helmet');
    for (const m of [...this.near, ...this.far]) if (((m as THREE.Mesh).material as THREE.Material).name === 'hair') m.layers.set(bare ? 0 : 31);
  }

  bone(name: BoneName) {
    const b = this.bones.get(name);
    if (!b) throw new Error(`Bone ${name} missing`);
    return b;
  }

  /** Shows the light mesh when the viewer is far away. */
  setDetail(distance: number) {
    const near = distance < NEAR;
    if (this.near[0]?.visible === near) return;
    for (const m of this.near) m.visible = near;
    for (const m of this.far) m.visible = !near;
  }

  /**
   * speed: ground speed in m/s. Standing, walking and running are blended continuously, and the
   * steps advance with the distance covered, so feet stay (all but) planted at any pace.
   */
  update(dt: number, speed: number) {
    if (this.lids?.visible) {
      // A blink takes about a sixth of a second; sometimes two come together.
      this.blinkIn -= dt;
      if (this.blinkIn < -0.16) this.blinkIn = Math.random() < 0.15 ? 0.12 : 1.8 + Math.random() * 4.5;
      this.lids.morphTargetInfluences![0] = this.blinkIn < 0 ? Math.sin((Math.min(0.16, -this.blinkIn) / 0.16) * Math.PI) ** 0.7 : 0;
    }
    if (this.lids?.visible && this.lids.morphTargetInfluences!.length > 1) {
      // Syllables: the mouth opens and shuts four or five times a second, with pauses.
      this.voice += dt;
      const v = this.voice;
      const say = Math.max(0, Math.sin(v * 27) * 0.5 + Math.sin(v * 17.3 + 1) * 0.5) * THREE.MathUtils.smoothstep(Math.sin(v * 1.9) + Math.sin(v * 0.73), -0.5, 0.2);
      this.lids.morphTargetInfluences![1] = say * this.speaking;
    }
    const k = 1 - Math.exp(-dt * 9);
    const moving = THREE.MathUtils.smoothstep(speed, 0.05, 0.7);
    const running = THREE.MathUtils.smoothstep(speed, RUN_FROM, RUN_FULL);
    this.moving += (moving - this.moving) * (dt ? k : 1);
    this.running += (running - this.running) * (dt ? k : 1);

    if (this.waveLeft > 0) this.waveLeft -= dt;
    const wave = this.waveLeft > 0.35 && speed < 0.4 ? 1 : 0;
    this.waving += (wave - this.waving) * (1 - Math.exp(-dt * 7));

    // Slower people take shorter steps as well as fewer. A short step is the recorded one eased towards standing, so the
    // feet still move exactly as fast as the ground.
    const size = this.size;
    const pace = THREE.MathUtils.lerp(this.paces[this.gait], this.paces.Run, this.running) * size;
    this.step += (THREE.MathUtils.clamp((speed / pace) ** 0.4, 0.6, 1) - this.step) * (dt ? k : 1);
    const stride = THREE.MathUtils.lerp(this.stride[this.gait], this.stride.Run, this.running) * size * this.step;
    const was = this.phase;
    this.phase = (this.phase + (speed * dt) / stride) % 1;
    if (this.onStep && speed > 0.3 && Math.floor(was * 2) !== Math.floor(this.phase * 2)) this.onStep(this.running);

    const a = this.act;
    const going = this.moving * this.step;
    const still = 1 - going;
    if (!this.moods.has(this.mood)) {
      const m = this.action(this.mood);
      m.time = Math.random() * m.getClip().duration; // nobody breathes in sync
      this.moods.set(this.mood, { a: m, w: this.moods.size ? 0 : 1 });
    }
    let sum = 0;
    const ease = dt ? 1 - Math.exp(-dt * 3.5) : 1;
    for (const [name, m] of this.moods) sum += m.w += ((name === this.mood ? 1 : 0) - m.w) * (this.moods.size > 1 ? ease : 1);
    for (const m of this.moods.values()) m.a.setEffectiveWeight((m.w / (sum || 1)) * still * (1 - this.waving));
    a.Wave.setEffectiveWeight(still * this.waving);
    for (const g of ['Walk', 'Phone', 'Pockets'] as const) {
      a[g].setEffectiveWeight(g === this.gait ? going * (1 - this.running) : 0);
      a[g].time = this.phase * a[g].getClip().duration;
    }
    a.Run.setEffectiveWeight(going * this.running);
    a.Run.time = this.phase * a.Run.getClip().duration;
    // The mixer only rewrites bones whose value changed, so undo last frame's pose first.
    for (const [b, c] of this.clean) {
      b.quaternion.copy(c.q);
      b.position.copy(c.p);
    }
    this.mixer.update(dt);
    // Greetings and glances lie on top of whatever the body is doing.
    const g = this.greeting;
    g.left -= dt;
    g.k = THREE.MathUtils.clamp(g.k + (g.left > 0 ? dt * 3.2 : -dt * 2.8), 0, 1);
    const e = this.gaze;
    e.left -= dt;
    e.k += ((e.left > 0 ? 1 : 0) - e.k) * (1 - Math.exp(-dt * 5));
    this.nodding = Math.max(0, this.nodding - dt);
    const extra = g.k > 0 || e.k > 0.01 || this.nodding > 0;
    if (this.pose || extra) {
      for (const b of this.bones.values()) {
        const c = this.clean.get(b);
        if (c) {
          c.q.copy(b.quaternion);
          c.p.copy(b.position);
        } else this.clean.set(b, { q: b.quaternion.clone(), p: b.position.clone() });
      }
      this.pose?.(this);
      if (e.k > 0.01 || this.nodding > 0) look(this, e.at, e.k, this.nodding > 0 ? Math.sin((1 - this.nodding / 0.75) * Math.PI * 2) ** 2 * 0.2 : 0);
      if (g.k > 0) vanakkam(this, THREE.MathUtils.smootherstep(g.k, 0, 1));
    } else this.clean.clear();
  }

  /** Palms together for a moment. */
  vanakkam() {
    this.greeting.left = 1.9;
  }

  /** Looks at a point for some seconds. */
  regard(at: THREE.Vector3, seconds: number) {
    this.gaze.at.copy(at);
    this.gaze.left = Math.max(this.gaze.left, seconds);
  }

  nod() {
    this.nodding = 0.75;
  }

  /** Is this person answering someone just now? */
  get greets() {
    return this.waving > 0.1 || this.greeting.k > 0.1 || this.nodding > 0;
  }

  wave() {
    this.waveLeft = this.act.Wave.getClip().duration + 0.35;
    this.act.Wave.time = 0;
  }
}

/** GLTFLoader may name the mesh after its node or put it under a group with the node's name. */
function meshName(o: THREE.Object3D) {
  return /_far/.test(o.name) || /_far/.test(o.parent?.name ?? '') ? `${o.name}_far` : o.name;
}
