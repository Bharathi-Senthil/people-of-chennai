import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/**
 * The city's people: MakeHuman bodies and clothes (CC0) carrying recorded human motion
 * (CMU Graphics Lab for walking and running, 100STYLE, CC BY 4.0, for the rest), built by scripts/people/. Each GLB holds a full-detail mesh, a light
 * one for the distance, and its own clips.
 */
export const MODELS = ['m-hero', 'm-tee', 'm-shirt', 'm-casual', 'm-veshti', 'm-office', 'w-saree', 'w-tee', 'w-kurti', 'w-formal'] as const;
export type ModelId = (typeof MODELS)[number];

export interface HumanLook {
  model: ModelId;
  /** Dye for the upper garment (saree, kurti, tee, veshti shirt). Prints and gold borders keep their colour. */
  top?: string;
  /** Dye for the lower garment, or the blouse of a saree. */
  bottom?: string;
  /** Multiplies the skin: '#ffffff' leaves it as made. */
  skin?: string;
}

/** How someone walks when nobody is steering them. */
export type Gait = 'Walk' | 'Phone' | 'Pockets';

/** Ground covered by one full cycle (two steps) of each recorded clip, metres, for a 1.77 m body; build_people.py prints it. */
const STRIDE = { Walk: 1.5, Phone: 1.35, Pockets: 1.4, Run: 2.56 } as const;
/** The pace each clip was recorded at, m/s. */
const PACE = { Walk: 1.33, Phone: 1.01, Pockets: 1.05, Run: 3.45 } as const;
/** Speeds between which a walk turns into a run. */
const RUN_FROM = 2.0;
const RUN_FULL = 2.9;
/** Beyond this the light mesh is indistinguishable. */
const NEAR = 13;

const base = import.meta.env.BASE_URL;

export class HumanLibrary {
  private loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private models = new Map<ModelId, GLTF>();

  /** Loads the given people. onProgress gets 0..1. */
  async preload(ids: Iterable<ModelId>, onProgress?: (f: number) => void) {
    const wanted = [...new Set(ids)].filter((id) => !this.models.has(id));
    let done = 0;
    await Promise.all(
      wanted.map(async (id) => {
        const gltf = await this.loader.loadAsync(`${base}models/people/${id}.glb`);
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
    return new Human(gltf, look);
  }
}

/**
 * Vertex colours are dye masks: red = upper garment, green = lower, blue = skin, all three = eyes. The dye only
 * takes on grey cloth, so gold borders, prints and denim come through untouched.
 */
function dyed(src: THREE.MeshStandardMaterial, look: HumanLook) {
  const mat = src.clone();
  mat.metalness = 0;
  if (src.name === 'hair') {
    mat.alphaTest = 0.3;
    mat.transparent = false;
    mat.depthWrite = true;
    mat.alphaToCoverage = true;
    mat.side = THREE.DoubleSide;
    mat.roughness = 0.62;
    mat.envMapIntensity = 0.55;
    mat.vertexColors = false;
    return mat;
  }
  mat.side = THREE.DoubleSide; // skirts and sleeves are open cloth
  mat.vertexColors = true;
  mat.envMapIntensity = 0.9;
  const uniforms = {
    dyeTop: { value: new THREE.Color(look.top ?? '#ffffff') },
    dyeBottom: { value: new THREE.Color(look.bottom ?? '#ffffff') },
    dyeSkin: { value: new THREE.Color(look.skin ?? '#ffffff') },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 dyeTop;\nuniform vec3 dyeBottom;\nuniform vec3 dyeSkin;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        {
          float eye = step(0.9, min(vColor.r, min(vColor.g, vColor.b)));
          vec3 k = vColor.rgb * (1.0 - eye);
          float hi = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
          float lo = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
          float grey = 1.0 - smoothstep(0.12, 0.35, (hi - lo) / (hi + 0.02));
          diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(1.0), dyeTop, k.r) * mix(vec3(1.0), dyeBottom, k.g), grey);
          diffuseColor.rgb *= mix(vec3(1.0), dyeSkin, k.b) * (1.0 - 0.2 * eye);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.86, 0.5, vColor.b);\nfloat wet = step(0.9, min(vColor.r, min(vColor.g, vColor.b)));\nroughnessFactor = mix(roughnessFactor, 0.06, wet);\nfloat flesh = vColor.b * (1.0 - wet);')
      // Light bleeds through skin: the edge of a shadow glows red instead of going grey.
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          float nl = dot(normal, directionalLights[0].direction);
          float bleed = smoothstep(-0.35, 0.05, nl) * smoothstep(0.5, 0.0, nl);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.28, 0.16) * directionalLights[0].color * bleed * 0.045 * flesh;
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.06, 0.99, 0.95), flesh);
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
  private act: Record<'Idle' | 'Wave' | 'Run' | Gait, THREE.AnimationAction>;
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
  private waving = 0;
  private waveLeft = 0;
  /** The mesh with eyelids, and when they next close. */
  private lids?: THREE.SkinnedMesh;
  private blinkIn = 1 + Math.random() * 4;

  constructor(gltf: GLTF, look: HumanLook) {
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
    this.root.add(model);
    this.height = 1.7;
    const head = this.bones.get('head');
    if (head) {
      model.updateMatrixWorld(true);
      this.height = head.getWorldPosition(new THREE.Vector3()).y + 0.2;
      this.headRest.copy(head.matrixWorld);
    }

    this.mixer = new THREE.AnimationMixer(model);
    const action = (name: string) => {
      const clip = THREE.AnimationClip.findByName(gltf.animations, name);
      if (!clip) throw new Error(`Animation clip ${name} missing`);
      const a = this.mixer.clipAction(clip);
      a.play();
      a.setEffectiveWeight(0);
      return a;
    };
    this.act = { Idle: action('Idle'), Wave: action('Wave'), Run: action('Run'), Walk: action('Walk'), Phone: action('Phone'), Pockets: action('Pockets') };
    this.act.Idle.time = Math.random() * this.act.Idle.getClip().duration; // nobody breathes in sync
    for (const k of ['Walk', 'Run', 'Phone', 'Pockets'] as const) this.act[k].setEffectiveTimeScale(0); // driven by distance walked
    this.update(0, 0);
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
    const size = this.height / 1.77;
    const pace = THREE.MathUtils.lerp(PACE[this.gait], PACE.Run, this.running) * size;
    this.step += (THREE.MathUtils.clamp((speed / pace) ** 0.4, 0.6, 1) - this.step) * (dt ? k : 1);
    const stride = THREE.MathUtils.lerp(STRIDE[this.gait], STRIDE.Run, this.running) * size * this.step;
    const was = this.phase;
    this.phase = (this.phase + (speed * dt) / stride) % 1;
    if (this.onStep && speed > 0.3 && Math.floor(was * 2) !== Math.floor(this.phase * 2)) this.onStep(this.running);

    const a = this.act;
    const going = this.moving * this.step;
    const still = 1 - going;
    a.Idle.setEffectiveWeight(still * (1 - this.waving));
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
    if (this.pose) {
      for (const b of this.bones.values()) {
        const c = this.clean.get(b);
        if (c) {
          c.q.copy(b.quaternion);
          c.p.copy(b.position);
        } else this.clean.set(b, { q: b.quaternion.clone(), p: b.position.clone() });
      }
      this.pose(this);
    } else this.clean.clear();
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
