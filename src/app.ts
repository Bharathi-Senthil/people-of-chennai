import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { COLORS, SEED } from './config';
import { FollowCamera, Input } from './core/controls';
import { isSoftwareRenderer } from './core/gpu';
import { Pacer, Post, type Quality } from './core/post';
import { PEOPLE, PLAYER_LOOK, type Person } from './data/people';
import { Sound } from './core/sound';
import { Bicycle } from './entities/bicycle';
import { Drive, HANDLING } from './entities/drive';
import { Evicted } from './entities/evicted';
import { HumanLibrary } from './entities/humans';
import { Npc } from './entities/npc';
import { Pedestrians } from './entities/pedestrians';
import { Player } from './entities/player';
import { Cows, Traffic, type Vehicle } from './entities/traffic';
import { Colliders } from './world/colliders';
import { Geo, inflate, mapUrl, type Landmark } from './world/geo';
import { FRONT, Landmarks } from './world/landmarks';
import { Streets } from './world/streets';
import { terrain } from './world/terrain';
import { City, Ground } from './world/tiles';
import { SKY_TURN, Sea, createLights, createSky, skyLight } from './world/environment';
import { createMaterials, decalTexture, shopSignTexture, windTime, type Materials } from './world/materials';
import { Signals } from './world/signals';
import { Surfaces } from './world/surfaces';
import { Joystick } from './ui/joystick';
import { CityMap, distance } from './ui/map';
import { UI } from './ui/ui';

type Mode = 'loading' | 'intro' | 'transition' | 'play';

const MEET_RADIUS = 4.5;
const RIDE_RADIUS = 2.6;
const MET_KEY = 'poc.met';

/** Phones and tablets: show the thumb-stick and spend less on pixels and shadows. */
const COARSE = matchMedia('(pointer: coarse)').matches;

/** Portrait phones get a taller view so the street ahead isn't cropped away. */
const fovFor = (aspect: number) => (aspect < 1 ? 50 + Math.min(14, (1 - aspect) * 25) : 50);

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** `?quality=0|1|2` fixes the effects level (for checks and screenshots); otherwise it adapts. */
const FORCED = new URLSearchParams(location.search).get('quality');

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export class App {
  private renderer: THREE.WebGLRenderer;
  private labels = new CSS2DRenderer();
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(fovFor(innerWidth / innerHeight), innerWidth / innerHeight, 0.5, 7000);
  private timer = new THREE.Timer();
  private ui = new UI();
  private input: Input;
  private follow: FollowCamera;
  private surfaces: Surfaces;
  private materials: Materials;
  private post: Post;
  private pacer: Pacer;
  private basePixels: number;
  /** No graphics card: a quieter city with cheaper frames. */
  private lite: boolean;
  private frames = 0;
  private fov = fovFor(innerWidth / innerHeight);
  private lights = createLights(this.scene, COARSE ? 1024 : 2048);

  private mode: Mode = 'loading';
  private t = 0;
  private transition = { t: 0, fromPos: new THREE.Vector3(), fromLook: new THREE.Vector3() };

  private player?: Player;
  private colliders = new Colliders();
  private geo!: Geo;
  private streets!: Streets;
  private city!: City;
  private landmarks!: Landmarks;
  /** Where you arrive, and the way you face: in front of the Kapaleeshwarar temple's great gopuram. */
  private spawn = { x: 0, z: 0, heading: 0 };
  private introLook = new THREE.Vector3(0, 12, 0);
  private travelling = false;
  private sky: THREE.Mesh;
  private bike?: Bicycle;
  private signals?: Signals;
  private riding = false;
  /** Set while the player is at the wheel of something from the traffic. */
  private drive: Drive | null = null;
  private evicted: Evicted[] = [];
  private sound = new Sound();
  private map = new CityMap();
  private pin: CSS2DObject;
  /** Riding view: from behind, or over the handlebars. */
  private firstPerson = false;
  private lastFrame = 0;
  private eye = new THREE.Vector3();
  private look = { yaw: 0, pitch: 0 };
  private step = 0;
  private npcs: Npc[] = [];
  private traffic?: Traffic;
  private cows?: Cows;
  private pedestrians?: Pedestrians;
  private humans = new HumanLibrary();
  private sea?: Sea;
  private nearest: Npc | null = null;
  private pendingMeet: Npc | null = null;
  private talkingTo: Npc | null = null;
  private met = new Set<string>(JSON.parse(localStorage.getItem(MET_KEY) ?? '[]'));
  private raycaster = new THREE.Raycaster();

  constructor(stage: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    const slow = (this.lite = isSoftwareRenderer(this.renderer) && FORCED === null);
    // Without a graphics card every pixel is drawn by the processor: draw far fewer of them.
    this.basePixels = slow ? 0.5 : Math.min(devicePixelRatio, COARSE ? 1.5 : 1.75);
    this.renderer.setPixelRatio(this.basePixels);
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping; // Post applies the film curve
    stage.append(this.renderer.domElement);
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.surfaces = new Surfaces(aniso);
    this.materials = createMaterials(this.surfaces);
    // Sharper facade textures at grazing angles (less window shimmer).
    for (const m of Object.values(this.materials)) {
      const map = (m as THREE.MeshStandardMaterial).map;
      if (map) map.anisotropy = aniso;
    }
    const quality = (FORCED !== null ? Math.min(2, Math.max(0, Number(FORCED) || 0)) : slow ? 0 : COARSE ? 1 : 2) as Quality;
    this.post = new Post(this.renderer, quality, slow ? 0 : 4);
    this.post.exposure = 1.2;
    this.post.resize();
    this.pacer = new Pacer(this.post, (scale) => {
      this.renderer.setPixelRatio(this.basePixels * scale);
      this.post.resize();
    });

    this.labels.setSize(innerWidth, innerHeight);
    this.labels.domElement.className = 'labels';
    stage.append(this.labels.domElement);

    this.scene.fog = new THREE.Fog(COLORS.fog, 60, 950);
    this.sky = createSky(this.surfaces.sky);
    this.scene.add(this.sky);
    this.follow = new FollowCamera(this.camera);
    this.input = new Input(stage);
    this.input.onClick = (ndc) => this.handleClick(ndc);
    this.input.onKey = (code) => this.handleKey(code);
    this.ui.onMetClick(() => this.openDirectory());
    this.ui.onPromptClick(() => this.nearest && !this.ui.cardOpen && this.meet(this.nearest));
    this.ui.onRide(() => this.toggleRide());
    this.ui.onHorn(() => this.horn());
    this.ui.onSound(() => this.sound.toggle(), this.sound.muted);
    const pin = document.createElement('div');
    pin.innerHTML = '<div class="pin"><span></span><i></i></div>';
    this.pin = new CSS2DObject(pin);
    this.pin.visible = false;
    this.scene.add(this.pin);
    this.map.onTarget = (p, arrived) => {
      if (p) this.pin.position.set(p.x, 2.6, p.z);
      if (arrived) this.ui.toast('You have arrived');
      this.pin.visible = !!p;
    };
    this.map.onTravel = (m) => void this.travel(m);
    this.map.onVisit = (id) => void this.goTo(PEOPLE.find((p) => p.id === id)!);
    this.ui.onView(() => this.toggleView());
    new Joystick(document.getElementById('stick-zone')!, this.input.stick);
    // Touch UI (stick, touch hints) for touch screens, and for anyone who touches the screen.
    if (COARSE) document.body.classList.add('touch');
    addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') document.body.classList.add('touch');
      else if (e.pointerType === 'mouse') document.body.classList.remove('touch');
    }, { capture: true });

    addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this.frame());
    this.setMode('loading');
  }

  async start() {
    const gate = isSoftwareRenderer(this.renderer) ? this.ui.showGpuWarning() : Promise.resolve();
    try {
      await this.load();
    } catch (err) {
      console.error(err);
      this.ui.showError('Couldn’t load the city. Check your connection and reload.');
      return;
    }
    await gate;
    this.setMode('intro');
    await this.ui.waitForEnter();
    this.beginTransition();
  }

  // ---------------------------------------------------------------------------

  private async load() {
    // Fetch the people models while the city is being built.
    let peopleProgress = 0;
    const peopleReady = this.humans.preload(
      [PLAYER_LOOK.model, ...PEOPLE.map((p) => p.look.model), ...Pedestrians.models, ...Traffic.models],
      (f) => (peopleProgress = f),
    );
    peopleReady.catch(() => {}); // surfaced when awaited below

    const stages: Array<[string, (p: (f: number) => void) => void | Promise<void>]> = [
      ['Brewing the filter coffee…', async () => {
        const [light, geo, streets] = await Promise.all([
          skyLight(this.renderer), Geo.load(), inflate(mapUrl('streets.bin')).then((b) => new Streets(b)), this.surfaces.ready,
        ]);
        this.scene.environment = light;
        this.scene.environmentRotation.y = SKY_TURN;
        this.scene.environmentIntensity = 1.05;
        this.geo = geo;
        this.streets = streets;
        // Lettering waits for the display font.
        for (const [key, tex] of [['signs', shopSignTexture()], ['decals', decalTexture()]] as const) {
          const m = this.materials[key] as THREE.MeshStandardMaterial;
          m.map = tex;
          m.needsUpdate = true;
        }
        const k = geo.landmark('kapali');
        const east = k.angle! + Math.PI / 2;
        const at = streets.nearest(k.x + Math.cos(east) * 66, k.z + Math.sin(east) * 66);
        this.spawn = { x: at.x, z: at.z, heading: Math.atan2(k.x - at.x, k.z - at.z) };
        this.introLook.set(k.x, 13, k.z);
        this.lights.follow(this.introLook);
      }],
      ['Laying out the real streets…', async (progress) => {
        this.city = new City(this.materials, this.geo, this.colliders);
        this.city.far = this.lite ? 420 : COARSE ? 800 : 1250;
        this.city.near = this.lite ? 60 : COARSE ? 130 : 190;
        terrain.height = (x, z) => this.city.height(x, z);
        terrain.open = (x, z) => this.city.open(x, z);
        this.scene.add(this.city.group);
        await this.city.prepare(this.spawn.x, this.spawn.z, progress);
      }],
      ['Raising the gopuram…', () => {
        this.landmarks = new Landmarks(this.materials, this.colliders, this.geo);
        this.landmarks.update(this.spawn.x, this.spawn.z, 4, this.lite ? 250 : 900);
        this.scene.add(this.landmarks.group);
        this.sea = new Sea(this.geo.meta.coast);
        this.scene.add(this.sea.group);
      }],
      ['Inviting the people…', async (progress) => {
        while (peopleProgress < 1) {
          progress(peopleProgress);
          if (await Promise.race([peopleReady.then(() => true), nextFrame().then(() => false)])) break;
        }
        await peopleReady;
        const { colliders, streets, spawn } = this;
        this.signals = new Signals(this.materials, colliders, streets);
        this.cows = new Cows(SEED + 2, this.materials, this.cowSpots());
        this.traffic = new Traffic(SEED + 1, this.materials, this.humans, this.signals, streets, this.lite ? 0.3 : COARSE ? 0.7 : 1);
        this.traffic.scatter(spawn.x, spawn.z);
        this.bike = new Bicycle(this.materials, colliders);
        const c = Math.cos(spawn.heading);
        const n = Math.sin(spawn.heading);
        this.bike.place(spawn.x + c * 1.7 + n * 1.2, spawn.z - n * 1.7 + c * 1.2, spawn.heading + 1.2);
        this.bike.setRider(null);
        this.scene.add(this.signals.group, this.traffic.group, this.cows.group, this.bike.root);
        this.follow.colliders = colliders;
        this.map.build(this.city, this.geo, streets);
        this.player = new Player(this.humans.create(PLAYER_LOOK), new THREE.Vector3(spawn.x, terrain.height(spawn.x, spawn.z), spawn.z), colliders);
        this.player.teleport(spawn.x, spawn.z, spawn.heading);
        this.scene.add(this.player.object);
        for (const p of PEOPLE) {
          const at = this.geo.at(...p.spot.at);
          const npc = new Npc(p, this.humans.create(p.look), { ...at, facing: this.facingStreet(at.x, at.z) });
          npc.setMet(this.met.has(p.id));
          this.npcs.push(npc);
          this.scene.add(npc.object);
        }
        this.settle();
        this.ui.setMet(this.metCount(), PEOPLE.length);
        this.pedestrians = new Pedestrians(this.humans, SEED + 3, this.lite ? 5 : COARSE ? 12 : 22, streets, colliders);
        this.pedestrians.scatter(spawn.x, spawn.z);
        this.scene.add(this.pedestrians.group);
      }],
      ['Lighting the streets…', async () => {
        // Everything the first ride will need is on the graphics card before the curtain goes up.
        this.updateIntroCamera();
        await this.renderer.compileAsync(this.scene, this.camera);
      }],
    ];

    for (let i = 0; i < stages.length; i++) {
      const [text, run] = stages[i];
      this.ui.setProgress(i / stages.length, text);
      await nextFrame();
      await nextFrame();
      await run((f) => this.ui.setProgress((i + f) / stages.length, text));
    }
    this.ui.setProgress(1, 'Vanakkam!');
    await nextFrame();
  }

  private cowSpots(): Array<[number, number]> {
    const { x, z } = this.spawn;
    const near = [...this.streets.within(x - 160, z - 160, x + 160, z + 160)].filter((e) => this.streets.length[e] > 20);
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    return [3, 11].map((k) => {
      const e = near[(k * 7) % near.length];
      this.streets.sample(e * 2, this.streets.length[e] / 2, p);
      const off = this.streets.width[e] / 2 - 0.4;
      return [p.x + p.dz * off, p.z - p.dx * off];
    });
  }

  private facingStreet(x: number, z: number) {
    const s = this.streets.nearest(x, z, 90);
    return s.edge < 0 ? Math.PI / 2 : Math.atan2(s.x - x, s.z - z);
  }

  private settled = new Set<Npc>();
  /** Once their street has loaded, stands people on free ground beside the road rather than in a wall or in traffic. */
  private settle() {
    for (const n of this.npcs) {
      if (this.settled.has(n) || !this.city.has(n.position.x, n.position.z) || Math.hypot(n.position.x - this.focusOrSpawn.x, n.position.z - this.focusOrSpawn.z) > 260) continue;
      this.settled.add(n);
      const free = this.freeSpot(n.position.x, n.position.z, 0.7);
      n.position.x = free.x;
      n.position.z = free.z;
      n.turnTo(this.facingStreet(free.x, free.z));
      this.colliders.addCentered(free.x, free.z, 0.5, 0.5, 2);
    }
  }

  /** The closest place to a point where one can stand: not in a building, on the carriageway or in the water. */
  private freeSpot(x: number, z: number, r: number) {
    for (let k = 0; k < 260; k++) {
      const a = k * 2.4;
      const d = Math.sqrt(k) * 1.5;
      const p = { x: x + Math.cos(a) * d, z: z + Math.sin(a) * d };
      if ([[0, 0], [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]].every(([u, v]) => this.city.open(p.x + u, p.z + v)) && this.city.ground(p.x, p.z) !== Ground.Road && !this.colliders.blocked(p.x, p.z, r)) return p;
    }
    return { x, z };
  }

  /** Is there an unbroken view between two points on the ground? */
  private clearView(ax: number, az: number, bx: number, bz: number, r = 0.25) {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.8);
    for (let i = 0; i <= n; i++) if (this.colliders.occludes(ax + ((bx - ax) * i) / n, 1.6, az + ((bz - az) * i) / n, r)) return false;
    return true;
  }

  private get focusOrSpawn() {
    return this.player ? this.focus : this.spawn;
  }

  /** Neighbourhood name at a point. */
  private areaAt(x: number, z: number) {
    return this.geo.area(x, z, this.city.ground(x, z) === Ground.Sand);
  }

  private streetAt(x: number, z: number) {
    const near = this.streets.nearest(x, z, 26, (e) => this.streets.name[e] > 0);
    return near.edge < 0 ? null : this.geo.meta.names[this.streets.name[near.edge]];
  }

  /** Goes to a famous place: the screen dims while that part of the city loads. */
  private async travel(m: Landmark) {
    // Arrive in front of the place, as far back as its size asks for and the buildings opposite allow.
    const f = FRONT[m.id] ?? [0, 1];
    const n = Math.hypot(...f);
    const base = Math.atan2(f[0] / n, f[1] / n);
    const deep = m.shape ? Math.max(...m.shape.map(([x, z]) => (x * f[0] + z * f[1]) / n)) : (m.size ?? 20);
    const wish = 20 + Math.min(46, (m.long ?? 24) * 0.42);
    const at = (turn: number, back: number) => ({ x: m.x + Math.sin(base + turn) * (deep + back), z: m.z + Math.cos(base + turn) * (deep + back) });
    const onBeach = m.id === 'marina' || m.id === 'elliots';
    if (onBeach) return void (await this.arrive(this.geo.coast(m.z) - 34, m.z, Math.PI / 2, m.name));
    const hint = at(0, wish);
    await this.arrive(hint.x, hint.z, base + Math.PI, m.name, () => {
      let best = { ...hint, score: -Infinity };
      for (const turn of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
        for (let back = 10; back <= wish + 12; back += 4) {
          const p = at(turn, back);
          if (!this.city.open(p.x, p.z) || this.colliders.blocked(p.x, p.z, 0.8)) continue;
          const near = at(turn, 2);
          if (!this.clearView(p.x, p.z, near.x, near.z)) break;
          const score = -Math.abs(back - wish) - Math.abs(turn) * 14 - (this.city.ground(p.x, p.z) === Ground.Road ? 3 : 0);
          if (score > best.score) best = { ...p, score };
        }
      }
      return { x: best.x, z: best.z, heading: Math.atan2(m.x - best.x, m.z - best.z) };
    });
  }

  /** Loads a part of the city and stands there. `pick` may choose the exact spot once it has loaded. */
  private async arrive(x: number, z: number, heading: number, name: string, pick?: () => { x: number; z: number; heading: number }) {
    if (this.travelling || !this.player) return false;
    if (this.riding || this.drive) this.getOff();
    this.travelling = true;
    this.ui.veil(`Going to ${name}…`);
    this.player.setWalkTarget(null);
    try {
      await new Promise((r) => setTimeout(r, REDUCED ? 0 : 320));
      await this.city.prepare(x, z);
      this.landmarks.update(x, z, 5, 700);
      const spot = pick?.();
      if (spot) heading = spot.heading;
      const p = spot ?? this.freeSpot(x, z, 0.5);
      this.player.teleport(p.x, p.z, heading);
      this.traffic!.scatter(p.x, p.z);
      this.pedestrians!.scatter(p.x, p.z);
      this.settle();
      // The bicycle comes along.
      const b = this.freeSpot(p.x + Math.cos(heading) * 2.2, p.z - Math.sin(heading) * 2.2, 0.6);
      this.bike!.place(b.x, b.z, heading + 0.6);
      this.bike!.setRider(null);
      this.follow.yaw = heading + Math.PI;
      this.follow.pitch = -0.03;
      this.follow.distance = 6.5;
      this.follow.target.copy(this.player.position).add(new THREE.Vector3(0, 1.4, 0));
      this.follow.roomiest([0, 0.35, -0.35, 0.8, -0.8].map((o) => heading + Math.PI + o));
      this.follow.snap();
      this.lights.follow(this.player.position);
      this.map.setTarget(null);
    } finally {
      this.travelling = false;
      this.ui.veil(null);
    }
    this.ui.toast(name);
    return true;
  }

  private setMode(mode: Mode) {
    this.mode = mode;
    document.body.dataset.state = mode;
  }

  private beginTransition() {
    this.transition.t = 0;
    this.transition.fromPos.copy(this.camera.position);
    this.transition.fromLook.copy(this.introLook);
    this.follow.target.copy(this.player!.position).add(new THREE.Vector3(0, 1.4, 0));
    this.follow.yaw = this.spawn.heading + Math.PI;
    this.follow.pitch = 0.02;
    this.follow.distance = 6;
    this.follow.snap();
    this.ui.enterPlay();
    this.setMode('transition');
  }

  private frame() {
    const now = performance.now();
    const real = now - this.lastFrame;
    this.lastFrame = now;
    this.timer.update();
    // Ease out the jitter of the browser's timestamps: uneven steps read as stutter even at 60 fps.
    const raw = Math.min(this.timer.getDelta(), 0.1);
    this.step = this.step && Math.abs(raw - this.step) < 0.006 ? this.step + (raw - this.step) * 0.2 : raw;
    const dt = this.step;
    if (this.mode === 'loading') return; // the cover is up; leave the main thread to the builder
    if (FORCED === null) this.pacer.tick(real);
    this.t += dt;

    windTime.value = this.t;
    const here = this.mode === 'intro' ? this.introLook : this.focus;
    if (!this.travelling) {
      this.city.update(here.x, here.z);
      if (++this.frames % 40 === 0) {
        this.landmarks.update(here.x, here.z, 1, this.lite ? 400 : 1500);
        this.settle();
      }
    }
    this.sea?.update(this.t, here.x, here.z);
    this.signals?.update(dt, here.x, here.z);
    this.traffic?.update(dt, this.onRoad(), this.camera, here);
    this.cows?.update(dt, this.t);
    this.pedestrians?.update(dt, this.mode === 'play' ? this.focus : null, this.camera, here);
    this.evicted = this.evicted.filter((e) => {
      const stay = e.update(dt, this.focus, this.camera);
      if (!stay) this.scene.remove(e.root);
      return stay;
    });

    switch (this.mode) {
      case 'intro':
        this.updateIntroCamera();
        break;
      case 'transition':
        this.updateTransition(dt);
        break;
      case 'play':
        this.updatePlay(dt);
        break;
    }
    if (this.player) {
      for (const npc of this.npcs) npc.update(dt, this.focus, this.camera);
      if (this.mode !== 'play') this.player.character.update(dt, 0);
      this.player.character.setDetail(this.camera.position.distanceTo(this.focus));
    }

    if (this.lite) this.renderer.shadowMap.autoUpdate = this.frames % 6 === 0;
    this.sky.position.copy(this.camera.position);
    if (REDUCED) this.post.speed = 0;
    this.post.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  /** Where the viewer's character is, on foot or on the bicycle. */
  private get focus() {
    return this.drive ? this.drive.position : this.riding ? this.bike!.position : this.player!.position;
  }

  /** Everyone drivers have to look out for. */
  private onRoad() {
    const list: Array<{ x: number; z: number }> = this.cows ? this.cows.positions : [];
    if (this.player && !this.drive) list.push(this.focus);
    list.push(...(this.traffic?.strays() ?? []));
    return list;
  }

  private updateIntroCamera() {
    const a = -0.9 + this.t * 0.03;
    const r = 78;
    this.camera.position.set(this.introLook.x + Math.cos(a) * r, 30 + Math.sin(this.t * 0.2) * 2, this.introLook.z + Math.sin(a) * r);
    this.camera.lookAt(this.introLook);
  }

  /** The opening flight: one continuous curve from the rooftops down into the street. */
  private updateTransition(dt: number) {
    const tr = this.transition;
    tr.t = Math.min(1, tr.t + dt / (REDUCED ? 0.2 : 3.8));
    const e = tr.t ** 3 * (tr.t * (tr.t * 6 - 15) + 10); // starts and lands at rest
    const to = this.follow.desired(new THREE.Vector3(), this.follow.target);
    const back = to.clone().sub(this.follow.target).setY(0).normalize();
    // Arrive along the street from behind, not through the rooftops.
    const via = to.clone().addScaledVector(back, 16).setY(26);
    const p = this.camera.position;
    const u = 1 - e;
    p.copy(tr.fromPos).multiplyScalar(u * u).addScaledVector(via, 2 * u * e).addScaledVector(to, e * e);
    const gaze = new THREE.Vector3().lerpVectors(tr.fromLook, this.follow.target, THREE.MathUtils.smootherstep(tr.t, 0, 0.8));
    this.camera.lookAt(gaze);
    this.post.speed = Math.sin(Math.PI * e) * 0.35;
    this.lights.follow(this.player!.position);
    if (tr.t >= 1) {
      this.post.speed = 0;
      this.follow.snap();
      this.setMode('play');
    }
  }

  private updatePlay(dt: number) {
    const player = this.player!;
    if (this.drive) this.updateDrive(dt);
    else if (this.riding) this.updateRide(dt);
    else {
      this.follow.applyInput(this.input.consumeDrag(), this.input.consumeZoom());
      if (!this.ui.cardOpen && !this.map.open && !this.ui.helpOpen && !this.travelling) player.update(dt, this.input, this.follow);
      else player.character.update(dt, 0);
      this.traffic!.resolve(player.position, 0.35);
      this.follow.target.copy(player.position).add(new THREE.Vector3(0, 1.4, 0));
      this.follow.update(dt);
      this.setLens(this.fov, 0.3, dt);
      this.post.speed = THREE.MathUtils.damp(this.post.speed, 0, 4, dt);
      const v = this.nearVehicle();
      const bike = this.bike!.position.distanceTo(player.position) < RIDE_RADIUS;
      if (this.ui.cardOpen || (!v && !bike)) this.ui.setRide('away');
      else this.ui.setRide('near', bike ? 'cycle' : HANDLING[v!.kind].name);
    }
    this.lights.follow(this.focus);

    // Who's within saying-hi distance?
    let best: Npc | null = null;
    let bestD = MEET_RADIUS;
    for (const npc of this.npcs) {
      const d = npc.position.distanceTo(this.focus);
      if (d < bestD) {
        best = npc;
        bestD = d;
      }
    }
    this.nearest = best;
    this.ui.showPrompt(best ? best.person.name : null);
    if (this.pendingMeet && this.pendingMeet.position.distanceTo(this.focus) < 2.8) {
      this.meet(this.pendingMeet);
      this.pendingMeet = null;
      player.setWalkTarget(null);
    }
    // Walk away and the card closes.
    if (this.talkingTo && this.talkingTo.position.distanceTo(this.focus) > MEET_RADIUS + 2) this.ui.closeCard();

    const f = this.focus;
    if (this.frames % 12 === 0) this.ui.setWhere(this.areaAt(f.x, f.z), this.streetAt(f.x, f.z));
    this.sound.ambience(THREE.MathUtils.smoothstep(f.x - this.geo.coast(f.z), -260, -15), this.drive ? Math.abs(this.drive.speed) : this.riding ? this.bike!.speed : 0);
    this.traffic!.reclaim(f, this.drive?.vehicle ?? null);
    this.map.update(this.mapState(), dt);
    const guide = this.map.target ? this.map.left : null;
    this.ui.setGuide(guide);
    if (guide !== null) {
      const el = this.pin.element.querySelector('span')!;
      const t = distance(guide);
      if (el.textContent !== t) el.textContent = t;
    }
  }

  private mapState() {
    const { camera, traffic, bike } = this;
    const f = this.focus;
    const dir = camera.getWorldDirection(this.eye);
    const heading = this.drive ? this.drive.pose.heading : this.riding ? bike!.heading : this.player!.object.rotation.y;
    return {
      me: { x: f.x, z: f.z, heading },
      view: Math.atan2(dir.x, dir.z),
      vehicles: traffic!.vehicles.filter((v) => v !== this.drive?.vehicle).map((v) => ({ ...traffic!.place(v), length: traffic!.fleet(v).length, kind: v.kind })),
      bike: this.riding ? null : { x: bike!.position.x, z: bike!.position.z },
      people: this.npcs.map((n) => ({ id: n.person.id, name: n.person.name, role: n.person.role, met: this.met.has(n.person.id), x: n.position.x, z: n.position.z })),
    };
  }

  private nearVehicle() {
    return this.traffic!.within(this.player!.position, 1.9);
  }

  private horn() {
    if (this.drive) this.sound.horn(this.drive.vehicle.kind === 'hatch' ? 'car' : this.drive.vehicle.kind);
    else if (this.riding) this.sound.horn('bicycle');
  }

  /** Thumb-stick or keys as go (-1..1) and turn (-1..1). */
  private wheel() {
    const { stick } = this.input;
    let go = this.input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    let turn = this.input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    const push = Math.hypot(stick.x, stick.y);
    if (push > 0) {
      go = stick.y > -0.35 ? Math.min(1, push * 1.1) : stick.y;
      turn = Math.sign(stick.x) * Math.abs(stick.x) ** 1.4;
    }
    if (this.map.open || this.ui.helpOpen) return { go: 0, turn: 0, push: 0 };
    return { go, turn, push };
  }

  private updateDrive(dt: number) {
    const d = this.drive!;
    const { h } = d;
    let { go, turn } = this.wheel();
    if (this.ui.cardOpen) [go, turn] = [d.speed > 0.2 ? -1 : 0, 0];
    d.update(dt, go, turn, this.input.keys.has('Space'));
    d.driver.update(dt, 0);
    const speed = Math.abs(d.speed);
    this.ui.setSpeed(speed * 3.6, h.top * 3.6);
    // Four gears: the note climbs, drops, and climbs again.
    const g = (speed / h.top) * 4;
    const gear = Math.min(3, Math.floor(g));
    this.sound.setEngine(Math.min(1, 0.12 + (g - gear) * 0.55 + gear * 0.1), d.throttle);
    if (d.bump > 0) {
      this.sound.thud(d.bump);
      this.shake = Math.max(this.shake, d.bump);
      d.bump = 0;
    }
    this.shake = THREE.MathUtils.damp(this.shake, 0, 6, dt);

    const drag = this.input.consumeDrag();
    const zoom = this.input.consumeZoom();
    const fast = THREE.MathUtils.smoothstep(speed, h.top * 0.4, h.top);
    this.post.speed = THREE.MathUtils.damp(this.post.speed, fast * 0.8, 3, dt);
    d.headless = this.firstPerson;
    if (this.firstPerson) {
      this.glance(drag, speed > 0.5, dt);
      d.carrier.localToWorld(this.eye.copy(h.eye));
      this.camera.position.copy(this.eye);
      this.camera.rotation.set((d.vehicle.kind === 'auto' ? -0.24 : d.vehicle.kind === 'scooter' ? -0.3 : -0.06) + this.look.pitch + d.pose.pitch * 0.5, d.pose.heading + Math.PI + this.look.yaw + d.pose.steer * 0.2, -d.pose.roll * 0.6, 'YXZ');
      this.setLens(this.fov + 14 + fast * 8, 0.08, dt);
    } else {
      this.follow.applyInput(drag, zoom);
      this.follow.trail(d.pose.heading + (d.speed < -1 ? Math.PI : 0), 1.6 + speed * 0.16, dt);
      this.follow.target.copy(d.position).add(new THREE.Vector3(0, h.height, 0));
      this.follow.update(dt, 13);
      this.setLens(this.fov + fast * 14, 0.3, dt);
    }
    if (this.shake > 0.01 && !REDUCED) {
      this.camera.position.y += Math.sin(this.t * 71) * this.shake * 0.05;
      this.camera.rotateZ(Math.sin(this.t * 53) * this.shake * 0.01);
    }
  }

  private shake = 0;

  /** Look around from the seat by dragging; the eyes drift back to the road once moving. */
  private glance(drag: { x: number; y: number }, moving: boolean, dt: number) {
    this.look.yaw = THREE.MathUtils.clamp(this.look.yaw - drag.x * 0.004, -1.9, 1.9);
    this.look.pitch = THREE.MathUtils.clamp(this.look.pitch - drag.y * 0.003, -0.7, 0.6);
    if (!drag.x && !drag.y && moving) {
      this.look.yaw = THREE.MathUtils.damp(this.look.yaw, 0, 1.2, dt);
      this.look.pitch = THREE.MathUtils.damp(this.look.pitch, 0, 1.2, dt);
    }
  }

  private updateRide(dt: number) {
    const bike = this.bike!;
    const { keys, stick } = this.input;
    let { go, turn, push } = this.wheel();
    if (keys.has('Space')) go = -1;
    const sprint = push > 0 ? push >= 0.95 && stick.y > 0.5 : keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (this.ui.cardOpen) [go, turn] = [-1, 0];
    bike.update(dt, go, turn, sprint);
    this.traffic!.resolve(bike.position, 0.45);
    this.player!.character.update(dt, 0);
    this.ui.setSpeed(bike.speed * 3.6, 36);

    const drag = this.input.consumeDrag();
    const zoom = this.input.consumeZoom();
    const fast = THREE.MathUtils.smoothstep(bike.speed, 3.5, 9);
    this.post.speed = THREE.MathUtils.damp(this.post.speed, fast * (this.firstPerson ? 1 : 0.7), 3, dt);
    if (this.firstPerson) {
      this.glance(drag, bike.speed > 0.5, dt);
      bike.carrier.updateWorldMatrix(true, false);
      bike.carrier.localToWorld(this.eye.set(0, 1.4, 0.03));
      this.camera.position.copy(this.eye);
      this.camera.rotation.set(-0.36 + this.look.pitch, bike.heading + Math.PI + this.look.yaw + bike.steer * 0.25, bike.lean * 0.55, 'YXZ');
      this.setLens(this.fov + 22 + fast * 6, 0.08, dt);
    } else {
      this.follow.applyInput(drag, zoom);
      this.follow.trail(bike.heading, 1.4 + bike.speed * 0.25, dt);
      this.follow.target.copy(bike.position).add(new THREE.Vector3(0, 1.25, 0));
      this.follow.update(dt, 14);
      this.camera.rotateZ(bike.lean * 0.18);
      this.setLens(this.fov + fast * 12, 0.3, dt);
    }
    this.lights.follow(bike.position);
  }

  /** Eases the field of view; `near` changes at once. */
  private setLens(fov: number, near: number, dt: number) {
    const f = THREE.MathUtils.damp(this.camera.fov, fov, 4, dt);
    if (Math.abs(f - this.camera.fov) < 1e-3 && near === this.camera.near) return;
    this.camera.fov = f;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  /** The main button: gets on, in, off or out of whatever is at hand. */
  private toggleRide() {
    const { bike, player } = this;
    if (this.mode !== 'play' || !bike || !player || this.map.open) return;
    if (this.drive || this.riding) this.getOff();
    else {
      const v = this.nearVehicle();
      if (bike.position.distanceTo(player.position) <= RIDE_RADIUS) this.getOnBike();
      else if (v) this.takeVehicle(v);
      else return;
    }
    this.look.yaw = this.look.pitch = 0;
  }

  private getOnBike() {
    const bike = this.bike!;
    const player = this.player!;
    this.pendingMeet = null;
    player.setWalkTarget(null);
    bike.setRider(player.character);
    const root = player.character.root;
    bike.carrier.add(root);
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
    this.riding = true;
    this.follow.distance = 5.6;
    this.ui.setRide('riding', 'cycle');
  }

  private takeVehicle(v: Vehicle) {
    const player = this.player!;
    const traffic = this.traffic!;
    this.pendingMeet = null;
    player.setWalkTarget(null);
    const owned = !v.free; // left-behind vehicles have nobody in them
    const kind = HANDLING[v.kind];
    if (owned) {
      // Whoever was driving gets out on the far side and has something to say about it.
      const p = traffic.place(v);
      const side = Math.sign((player.position.x - p.x) * Math.cos(p.heading) - (player.position.z - p.z) * Math.sin(p.heading)) || 1;
      const off = traffic.halfWidth(v) + 0.7;
const aside = { x: -Math.cos(p.heading) * side, z: Math.sin(p.heading) * side };
      const e = new Evicted(this.humans.create(traffic.lookOfDriver(v)), p.x + aside.x * off, p.z + aside.z * off, aside, kind.name, this.colliders);
      this.evicted.push(e);
      this.scene.add(e.root);
    }
    this.drive = new Drive(v, traffic, this.colliders, player.character);
    this.scene.add(this.drive.carrier);
    this.follow.distance = kind.distance;
    this.follow.pitch = 0.2;
    this.sound.startEngine(v.kind === 'hatch' ? 'car' : v.kind);
    this.ui.setRide('riding', kind.name);
  }

  private getOff() {
    const player = this.player!;
    const root = player.character.root;
    let x: number;
    let z: number;
    let heading: number;
    if (this.drive) {
      const d = this.drive;
      const out = d.leave();
      [x, z, heading] = [out.x, out.z, d.pose.heading];
      this.scene.remove(d.carrier);
      this.drive = null;
      this.sound.stopEngine();
    } else {
      const bike = this.bike!;
      this.riding = false;
      bike.setRider(null);
      bike.headless = false;
      heading = bike.heading;
      // Step off to the left, as one does.
      x = bike.position.x + Math.cos(heading) * 0.75;
      z = bike.position.z - Math.sin(heading) * 0.75;
    }
    this.scene.add(root);
    player.teleport(x, z, heading);
    this.follow.distance = Math.min(this.follow.distance, 5.6);
    if (this.firstPerson) {
      this.follow.yaw = heading + Math.PI;
      this.follow.target.copy(player.position).add(new THREE.Vector3(0, 1.4, 0));
      this.follow.snap();
      this.firstPerson = false;
    }
  }

  private toggleView() {
    if (!this.riding && !this.drive) return;
    this.firstPerson = !this.firstPerson;
    if (this.riding) this.bike!.headless = this.firstPerson;
    this.look.yaw = this.look.pitch = 0;
    if (!this.firstPerson) {
      this.follow.yaw = (this.drive ? this.drive.pose.heading : this.bike!.heading) + Math.PI;
      this.follow.target.copy(this.focus).add(new THREE.Vector3(0, this.drive?.h.height ?? 1.25, 0));
      this.follow.snap();
    }
  }

  // ---------------------------------------------------------------------------

  private handleKey(code: string) {
    if (this.mode !== 'play') return;
    if (code === 'KeyM') this.map.toggle();
    else if (code === 'Escape' && (this.map.open || this.ui.helpOpen)) {
      this.map.toggle(false);
      this.ui.closeHelp();
    } else if (this.map.open) return;
    else if (code === 'KeyH') this.horn();
    else if (code === 'KeyF') this.toggleRide();
    else if (code === 'KeyV') this.toggleView();
    else if (code === 'KeyE' && this.nearest && !this.ui.cardOpen) this.meet(this.nearest);
    else if (code === 'Escape') this.ui.closeCard();
  }

  private handleClick(ndc: THREE.Vector2) {
    if (this.mode !== 'play' || !this.player) return;
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.npcs.map((n) => n.hit), false);
    if (hits.length) {
      const npc = hits[0].object.userData.npc as Npc;
      if (npc.position.distanceTo(this.focus) < MEET_RADIUS) this.meet(npc);
      else if (!this.riding && !this.drive) {
        this.pendingMeet = npc;
        this.player.setWalkTarget(npc.position);
      }
      return;
    }
    if (this.riding || this.drive) return;
    const ground = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ground)) {
      this.pendingMeet = null;
      this.ui.closeCard();
      this.player.setWalkTarget(ground);
    }
  }

  private meet(npc: Npc) {
    const p = npc.person;
    this.talkingTo = npc;
    this.ui.openCard(
      p,
      p.spot.place === this.areaAt(npc.position.x, npc.position.z) ? p.spot.place : `${p.spot.place}, ${this.areaAt(npc.position.x, npc.position.z)}`,
      this.met.has(p.id),
      () => {
        npc.character.wave();
        if (!this.riding && !this.drive) this.player?.character.wave();
        this.met.add(p.id);
        localStorage.setItem(MET_KEY, JSON.stringify([...this.met]));
        npc.setMet(true);
        this.ui.setMet(this.metCount(), PEOPLE.length);
      },
      () => (this.talkingTo = null),
    );
  }

  private openDirectory() {
    if (this.mode !== 'play') return;
    this.ui.toggleDirectory(
      this.npcs.map((n) => ({ person: n.person, area: n.person.spot.place, met: this.met.has(n.person.id) })),
      (person) => void this.goTo(person),
    );
  }

  /** Goes to someone, wherever in the city they are, and stands in front of them. */
  private async goTo(person: Person) {
    const npc = this.npcs.find((n) => n.person.id === person.id);
    if (!npc || !this.player) return;
    if (this.riding || this.drive) this.getOff();
    if (npc.position.distanceTo(this.player.position) > 200 && !(await this.arrive(npc.position.x, npc.position.z, 0, person.spot.place))) return;
    // Stand where there is room for both people and a camera over the shoulder that sees both faces.
    const n = npc.position;
    let best = { score: -1, x: n.x + Math.sin(npc.baseFacing) * 2.4, z: n.z + Math.cos(npc.baseFacing) * 2.4, yaw: npc.baseFacing };
    for (let k = 0; k < 12; k++) {
      const a = npc.baseFacing + ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 6;
      const p = { x: n.x + Math.sin(a) * 2.4, z: n.z + Math.cos(a) * 2.4 };
      if (!this.city.open(p.x, p.z) || this.colliders.blocked(p.x, p.z, 0.3)) continue;
      for (const o of [-0.6, 0.6]) {
        const c = { x: p.x + Math.sin(a + o) * 4, z: p.z + Math.cos(a + o) * 4 };
        const score = (this.clearView(p.x, p.z, c.x, c.z, 0.6) ? 2 : 0) + (this.clearView(n.x + Math.sin(a) * 0.7, n.z + Math.cos(a) * 0.7, c.x, c.z, 0.3) ? 2 : 0) + (this.city.ground(p.x, p.z) === Ground.Road ? 0 : 0.6) - k * 0.05;
        if (score > best.score) best = { score, ...p, yaw: a + o };
      }
    }
    this.player.teleport(best.x, best.z, Math.atan2(n.x - best.x, n.z - best.z));
    this.follow.yaw = best.yaw;
    this.follow.pitch = 0.12;
    this.follow.distance = Math.min(this.follow.distance, 4.2);
    this.follow.target.copy(this.player.position).add(new THREE.Vector3(0, 1.4, 0));
    this.follow.snap();
    this.meet(npc);
  }

  /** For automated checks: puts the player next to the closest vehicle, which stops for them. */
  standBesideVehicle() {
    const player = this.player!;
    const from = player.position.clone();
    const gap = (v: Vehicle) => {
      const p = this.traffic!.place(v);
      return Math.hypot(p.x - from.x, p.z - from.z);
    };
    const v = this.traffic!.vehicles.filter((o) => o.kind !== 'bus' && o.d >= 0).reduce((a, b) => (gap(b) < gap(a) ? b : a));
    v.v = 0;
    const p = this.traffic!.place(v);
    const off = this.traffic!.halfWidth(v) + 0.6;
    player.teleport(p.x + Math.cos(p.heading) * off, p.z - Math.sin(p.heading) * off, p.heading);
    this.pendingMeet = null;
  }

  /** Read-only state for automated checks. */
  snapshot() {
    const p = this.player ? this.focus : this.spawn;
    return { mode: this.mode, travelling: this.travelling, area: this.city ? this.areaAt(p.x, p.z) : '', riding: this.riding, driving: this.drive?.vehicle.kind ?? null, firstPerson: this.firstPerson, x: p.x, z: p.z, speed: (this.drive ?? (this.riding ? this.bike : this.player))?.speed ?? 0, lean: this.bike?.lean ?? 0, distance: this.follow.distance, yaw: this.follow.yaw };
  }

  private metCount() {
    return PEOPLE.filter((p) => this.met.has(p.id)).length;
  }

  private resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = this.fov = fovFor(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    this.labels.setSize(innerWidth, innerHeight);
    this.post.resize();
  }
}
