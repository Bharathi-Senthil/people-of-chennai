import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { SEED } from './config';
import { FollowCamera, Input } from './core/controls';
import { isSoftwareRenderer } from './core/gpu';
import { Pacer, Post, type Quality } from './core/post';
import { PEOPLE, type Person } from './data/people';
import { Sound, engineOf } from './core/sound';
import { OUTFITS, type Outfit } from './data/outfits';
import { GARAGE } from './data/garage';
import { Drive, HANDLING } from './entities/drive';
import { twoWheels, type Kind } from './entities/vehicles';
import { Evicted } from './entities/evicted';
import { HumanLibrary } from './entities/humans';
import { Npc } from './entities/npc';
import { Hangouts } from './entities/hangouts';
import { outdoors, Pedestrians, dressed } from './entities/pedestrians';
import { Player } from './entities/player';
import { shades } from './entities/shades';
import { loadBikes } from './entities/bikes';
import { Animals } from './entities/animals';
import { Traffic, type Vehicle } from './entities/traffic';
import { Colliders } from './world/colliders';
import { Geo, inflate, mapUrl, type Landmark } from './world/geo';
import { FRONT, Landmarks, loadStatues } from './world/landmarks';
import { Streets } from './world/streets';
import { terrain } from './world/terrain';
import { City, Ground } from './world/tiles';
import { Daylight, chennaiNow, liveWeather, type Weather } from './core/daylight';
import { night } from './core/night';
import { LampMap, Rain } from './world/rain';
import { Sea, createLights } from './world/environment';
import { createMaterials, decalTexture, shopSignTexture, windTime, type Materials } from './world/materials';
import { Lift } from './entities/lift';
import { Airport, type Pose as PlanePose } from './world/airport';
import { BusRoutes } from './world/busroutes';
import { BusStops } from './world/busstops';
import { hall, showFlights, travellers } from './world/terminal';
import { LIVERIES } from './entities/planes';
import { Greetings } from './entities/greet';
import { SAY, Voice } from './core/voice';
import { Metro, type Train } from './world/metro';
import { Shopfronts } from './world/shopfronts';
import { Signboards } from './world/signboards';
import { Worship } from './world/worship';
import { Towers } from './world/towers';
import { Signals } from './world/signals';
import { Surfaces } from './world/surfaces';
import { Joystick } from './ui/joystick';
import { CityMap, distance } from './ui/map';
import { UI } from './ui/ui';

type Mode = 'loading' | 'intro' | 'transition' | 'play';

const MEET_RADIUS = 4.5;
const MET_KEY = 'poc.met';
const OUTFIT_KEY = 'poc.outfit';
const GARAGE_KEY = 'poc.garage';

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
  private metro!: Metro;
  private towers!: Towers;
  private daylight!: Daylight;
  private rain!: Rain;
  private lampMap = new LampMap();
  private lampsAt = { x: Infinity, z: 0, version: -1 };
  private live = false;
  private townGlow = new THREE.HemisphereLight('#b9b4b4', '#e8b98a', 0);
  private boards!: Signboards;
  private shops?: Shopfronts;
  private worship!: Worship;
  private dressed = -1;
  private stops!: BusStops;
  private lift!: Lift;
  /** Riding as a passenger. `wish`: wants to get down at the next chance. */
  private aboard: { bus: Vehicle; wish: boolean } | { train: Train; wish: boolean; from: number } | { plane: number; from: number; told: string } | null = null;
  private airport!: Airport;
  private routes!: BusRoutes;
  private greetings?: Greetings;
  private voice!: Voice;
  private aboardAt = new THREE.Vector3();
  /** Looking down on the city; `rise` goes 0..1 on the way up. */
  private flight: { x: number; z: number; h: number; yaw: number; pitch: number; rise: number } | null = null;
  private outfit: Outfit = OUTFITS.find((o) => o.id === localStorage.getItem(OUTFIT_KEY)) ?? OUTFITS[0];
  /** The camera has swung round to show the player's clothes. */
  private dressing = false;
  private sky: THREE.Mesh;
  private signals?: Signals;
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
  private animals?: Animals;
  private pedestrians?: Pedestrians;
  private hangouts?: Hangouts;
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
    this.post.resize();
    this.pacer = new Pacer(this.post, (scale) => {
      this.renderer.setPixelRatio(this.basePixels * scale);
      this.post.resize();
    });

    this.labels.setSize(innerWidth, innerHeight);
    this.labels.domElement.className = 'labels';
    stage.append(this.labels.domElement);

    this.scene.fog = new THREE.Fog('#c9cdcb', 70, 1050);
    this.daylight = new Daylight(this.renderer, this.surfaces.sky);
    this.sky = this.daylight.sky;
    this.rain = new Rain(slow ? 900 : COARSE ? 2600 : 6500);
    this.scene.add(this.sky, this.rain.mesh, this.townGlow);
    night.lampMap.value = this.lampMap.texture;
    this.daylight.onThunder = (near) => this.sound.thunderclap(near);
    this.ui.dayPanel(this.daylight.hour, this.daylight.weather, (h) => this.setHour(h), (w) => void this.setWeather(w));
    this.follow = new FollowCamera(this.camera);
    this.input = new Input(stage);
    this.input.onClick = (ndc) => this.handleClick(ndc);
    this.input.onKey = (code) => this.handleKey(code);
    this.ui.onMetClick(() => this.openDirectory());
    this.ui.onPromptClick(() => this.nearest && !this.ui.cardOpen && this.meet(this.nearest));
    this.ui.onRide(() => this.toggleRide());
    this.ui.onHorn(() => this.horn());
    this.ui.onGreet(() => this.greet());
    this.ui.onOffer(() => this.offer());
    this.ui.onSky(() => this.toggleSky());
    this.ui.outfits(OUTFITS, this.outfit.id, (o) => void this.changeOutfit(o), (open) => (this.dressing = open));
    this.ui.garage(GARAGE, this.ownKind, (k) => this.chooseVehicle(k));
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
      [this.outfit.look.model, ...PEOPLE.map((p) => p.look.model), ...(COARSE ? [] : Pedestrians.models), ...Traffic.models],
      (f) => (peopleProgress = f),
    );
    peopleReady.catch(() => {}); // surfaced when awaited below

    const stages: Array<[string, (p: (f: number) => void) => void | Promise<void>]> = [
      ['Brewing the filter coffee…', async () => {
        const [geo, streets, stops, lines] = await Promise.all([
          Geo.load(), inflate(mapUrl('streets.bin')).then((b) => new Streets(b)), fetch(mapUrl('busstops.json')).then((r) => r.json()), fetch(mapUrl('busroutes.json')).then((r) => r.json()), this.surfaces.ready, loadStatues(), loadBikes(),
        ]);
        this.daylight.settle(this.scene);
        this.lights.aim(this.daylight.light);
        this.geo = geo;
        this.streets = streets;
        this.stops = new BusStops(this.materials, this.colliders, streets, stops, (this.routes = new BusRoutes(lines)));
        this.voice = new Voice(this.sound, (t) => this.ui.caption(t));
        // Lettering waits for the display font.
        for (const [key, tex] of [['signs', shopSignTexture()], ['decals', decalTexture()]] as const) {
          const m = this.materials[key] as THREE.MeshStandardMaterial;
          m.map = m.emissiveMap = tex;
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
        this.towers = new Towers(this.materials, this.colliders, this.geo.meta.sites);
        this.towers.update(this.spawn.x, this.spawn.z, 1, 900);
        this.scene.add(this.landmarks.group, this.towers.group);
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
        this.animals = new Animals(SEED + 2, streets, colliders);
        await this.animals.load(this.lite ? 2 : COARSE ? 4 : 8);
        this.animals.scatter(spawn.x, spawn.z);
        this.traffic = new Traffic(SEED + 1, this.materials, this.humans, this.signals, streets, this.lite ? 0.3 : COARSE ? 0.7 : 1);
        const c = Math.cos(spawn.heading);
        const n = Math.sin(spawn.heading);
        if (GARAGE[this.ownKind]) this.traffic.choose(this.ownKind);
        this.traffic.park(spawn.x + c * 1.7 + n * 1.2, spawn.z - n * 1.7 + c * 1.2, spawn.heading + 1.2);
        this.metro = new Metro(this.materials, colliders, this.geo.meta.metro, this.streets, (x, z) => (!this.city.has(x, z) ? 'unknown' : this.city.ground(x, z) === Ground.Road || !this.city.open(x, z) || colliders.blocked(x, z, 0.4) ? 'taken' : 'free'));
        this.boards = new Signboards(this.renderer);
        this.shops = new Shopfronts(this.materials, colliders, (x, z, r) => this.boards.near(x, z, r), (x, z, r) => this.city.fronts(x, z, r), this.lite ? 16 : COARSE ? 24 : 44, this.lite || COARSE);
        this.worship = new Worship(this.materials, colliders);
        await Promise.all([this.worship.load(), this.boards.loaded]);
        this.worship.update(spawn.x, spawn.z, 4);
        this.shops.update(0, spawn.x, spawn.z, this.daylight.hour, true);
        this.traffic.stops = this.stops;
        this.traffic.routes = this.routes;
        this.traffic.crossings(this.geo.meta.metro.gates ?? []);
        this.traffic.barrier = (x, z) => this.metro.barrier(x, z);
        this.airport = new Airport(this.materials, colliders);
        await this.airport.load();
        this.scene.add(this.airport.group);
        this.traffic.spare = (x, z, r) => this.city.has(x, z) && this.city.ground(x, z) !== Ground.Road && !colliders.blocked(x, z, r);
        this.metro.settle(spawn.x, spawn.z, this.lite ? 200 : 500);
        this.traffic.scatter(spawn.x, spawn.z);
        this.scene.add(this.signals.group, this.traffic.group, this.animals.group, this.metro.group, this.boards.mesh, this.stops.group, this.shops.group, this.worship.group);
        this.follow.colliders = colliders;
        this.map.build(this.city, this.geo, streets);
        this.player = new Player(this.dress(), new THREE.Vector3(spawn.x, terrain.height(spawn.x, spawn.z), spawn.z), colliders);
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
        this.pedestrians = new Pedestrians(this.humans, SEED + 3, this.lite ? 5 : COARSE ? 13 : 30, streets, colliders);
        this.pedestrians.scatter(spawn.x, spawn.z);
        this.hangouts = new Hangouts(this.humans, SEED + 5, this.lite ? 8 : COARSE ? 18 : 44, colliders, (x, z, r) => this.city.greenery.stands(x, z, r), (x, z) => this.city.ground(x, z), this.stops, (x, z, r) => this.lively(x, z, r), dressed);
        this.hangouts.scatter(spawn.x, spawn.z);
        this.scene.add(this.pedestrians.group, this.hangouts.group);
        this.lift = new Lift(this.npcs, this.pedestrians, this.geo, colliders);
        this.greetings = new Greetings(this.npcs, this.pedestrians, this.hangouts, this.lift);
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

  /** A new body in the chosen outfit. Its model must be loaded. */
  private dress() {
    const h = this.humans.create(this.outfit.look);
    if (this.outfit.shades) h.wear('shades', shades(this.materials));
    h.onStep = (running) => this.sound.footstep(running);
    return h;
  }

  private ownKind = (localStorage.getItem(GARAGE_KEY) as Kind | null) ?? 'scooty';

  /** Another vehicle of one's own: brought round to where one stands. */
  private chooseVehicle(kind: Kind) {
    this.ownKind = kind;
    localStorage.setItem(GARAGE_KEY, kind);
    const t = this.traffic;
    if (!t || !this.player || t.mine.kind === kind) return;
    this.leaveRide();
    t.choose(kind);
    const [x, z] = [this.player.position.x, this.player.position.z];
    this.bringRound(x, z, this.follow.yaw + Math.PI);
    this.ui.toast(`Your ${GARAGE[kind]!.name} is here`);
  }

  /** Parks the player's vehicle beside a spot, wherever there is room for it. */
  private bringRound(x: number, z: number, heading: number) {
    const two = twoWheels(this.traffic!.mine.kind);
    const off = two ? 2.2 : 3.2;
    const b = this.freeSpot(x + Math.cos(heading) * off, z - Math.sin(heading) * off, two ? 0.6 : 1.7);
    this.traffic!.park(b.x, b.z, heading + (two ? 0.6 : 0));
  }

  private async changeOutfit(o: Outfit) {
    this.outfit = o;
    localStorage.setItem(OUTFIT_KEY, o.id);
    await this.humans.preload([o.look.model]);
    if (this.outfit !== o || !this.player) return; // changed again meanwhile
    this.leaveRide();
    this.scene.remove(this.player.object);
    this.player.become(this.dress());
    this.scene.add(this.player.object);
    this.player.character.wave();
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
      n.solid = this.colliders.addCentered(free.x, free.z, 0.5, 0.5, 2);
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
    // A station is best seen from along its line, clear of the piers.
    const stop = m.kind === 'metro' || m.kind === 'rail' ? this.geo.meta.metro.stations.find((s) => s.x === m.x && s.z === m.z) : undefined;
    const f = stop ? [Math.cos(stop.angle), Math.sin(stop.angle)] : (FRONT[m.id] ?? [0, 1]);
    const n = Math.hypot(...f);
    const base = Math.atan2(f[0] / n, f[1] / n);
    const site = this.geo.meta.sites.find((s) => s.id === m.id); // has a model of its own: stand back and look
    const reach = site && Math.max(...site.parts.flatMap((p) => p.shape.map(([x, z]) => ((p.x + x - m.x) * f[0] + (p.z + z - m.z) * f[1]) / n)));
    const deep = reach !== undefined ? reach : m.shape ? Math.max(...m.shape.map(([x, z]) => (x * f[0] + z * f[1]) / n)) : stop && stop.h > 5 ? 66 : (m.size ?? 20);
    const own = !!site;
    const wish = own ? 55 : 20 + Math.min(46, (m.long ?? 24) * 0.42);
    const at = (turn: number, back: number) => ({ x: m.x + Math.sin(base + turn) * (deep + back), z: m.z + Math.cos(base + turn) * (deep + back) });
    if (m.kind === 'area') return void (await this.arrive(m.x, m.z, m.angle!, m.name));
    if (m.id === 'airport') {
      // At the kerb of Terminal 1, facing the doors.
      const t1 = site!.parts[Math.max(0, site!.names?.findIndex((n) => /Terminal 1/.test(n)) ?? 0)];
      return void (await this.arrive(t1.x, t1.z, 0, m.name, () => {
        const h = hall!;
        const q = new THREE.Vector3(4, 0, 10.5).applyMatrix4(h.m);
        return { x: q.x, z: q.z, heading: Math.atan2(-h.m.elements[8], -h.m.elements[10]) };
      }));
    }
    const onBeach = m.id === 'marina' || m.id === 'elliots';
    if (onBeach) return void (await this.arrive(this.geo.coast(m.z) - 34, m.z, Math.PI / 2, m.name));
    const hint = at(0, wish);
    await this.arrive(hint.x, hint.z, base + Math.PI, m.name, () => {
      let best = { ...hint, score: -Infinity };
      for (const turn of stop ? [0.2, -0.2, Math.PI - 0.2, Math.PI + 0.2, 0.4, -0.4, 0.8, -0.8, 1.57, -1.57] : [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
        for (let back = stop ? -20 : 10; back <= wish + 12; back += 4) {
          const p = at(turn, back);
          if (!this.city.open(p.x, p.z) || this.colliders.blocked(p.x, p.z, stop ? 3.5 : 0.8)) continue;
          const near = at(turn, 2);
          if (!this.clearView(p.x, p.z, near.x, near.z)) break;
          const score = -Math.abs(back - wish) - (stop ? 0 : Math.abs(turn) * 14) - (this.city.ground(p.x, p.z) === Ground.Road ? 3 : 0);
          if (score > best.score) best = { ...p, score };
        }
      }
      return { x: best.x, z: best.z, heading: Math.atan2(m.x - best.x, m.z - best.z) };
    });
    if (stop) {
      // Stand where one can walk straight in.
      const door = this.metro.way(stop);
      if (door && this.player) {
        const h = door.turn ?? Math.atan2(stop.x - door.x, stop.z - door.z);
        const back = door.turn === undefined ? 0 : 5;
        const p = this.colliders.blocked(door.x - Math.sin(h) * back, door.z - Math.cos(h) * back, 0.5) ? door : { x: door.x - Math.sin(h) * back, z: door.z - Math.cos(h) * back };
        this.player.teleport(p.x, p.z, h);
        this.follow.yaw = h + Math.PI;
        this.follow.pitch = 0.1;
        this.follow.target.copy(this.player.position).add(new THREE.Vector3(0, 1.4, 0));
        this.follow.snap();
      }
    }
    if (own) {
      this.follow.pitch = -0.05;
      this.follow.distance = 7.5;
      this.follow.snap();
    }
    if (m.kind === 'it' && m.floors && !own) this.landmarks.welcome(m, this.focus.x, this.focus.z, Math.atan2(m.x - this.focus.x, m.z - this.focus.z));
  }

  /** Loads a part of the city and stands there. `pick` may choose the exact spot once it has loaded. */
  private async arrive(x: number, z: number, heading: number, name: string, pick?: () => { x: number; z: number; heading: number }) {
    if (this.travelling || !this.player) return false;
    this.flight = null;
    this.leaveRide();
    this.travelling = true;
    this.ui.veil(`Going to ${name}…`);
    this.voice.hush();
    this.hallNear = false;
    this.boardsIn = 0;
    this.player.setWalkTarget(null);
    try {
      await new Promise((r) => setTimeout(r, REDUCED ? 0 : 320));
      await this.city.prepare(x, z);
      this.landmarks.update(x, z, 5, 700);
      this.towers.update(x, z, 3, 900);
      this.worship.update(x, z, 6);
      this.shops!.update(0, x, z, this.daylight.hour, true);
      const spot = pick?.();
      if (spot) heading = spot.heading;
      const p = spot ?? this.freeSpot(x, z, 0.5);
      this.player.teleport(p.x, p.z, heading);
      this.traffic!.scatter(p.x, p.z);
      this.pedestrians!.scatter(p.x, p.z);
      this.hangouts!.scatter(p.x, p.z);
      this.animals!.scatter(p.x, p.z);
      this.settle();
      // The scooty comes along.
      this.bringRound(p.x, p.z, heading);
      this.metro.settle(p.x, p.z, 450);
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
    this.ui.setWhere(this.areaAt(this.focus.x, this.focus.z), this.streetAt(this.focus.x, this.focus.z));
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
        this.towers.update(here.x, here.z, 1, this.lite ? 500 : 1500);
        this.settle();
      }
    }
    this.metro?.update(dt, here.x, here.z);
    this.airport?.update(dt, here.x, here.z);
    this.announce(dt);
    // The haze thins as one rises above it.
    const aloft = !!this.flight || (!!this.aboard && 'plane' in this.aboard && this.aboardAt.y > 40);
    const flying = aloft && !this.flight;
    // From an aeroplane one sees further, and the haze closes over what is not there yet.
    this.city.far = this.lite ? 420 : COARSE ? (flying ? 1200 : 800) : flying ? 2300 : 1250;
    const fog = this.scene.fog as THREE.Fog;
    const day = this.daylight;
    day.update(dt, this.scene);
    fog.far = THREE.MathUtils.damp(fog.far, (flying ? 2500 : aloft ? 3600 : 1050) * Math.sqrt(day.hazeScale) * (aloft ? 1 : Math.sqrt(day.hazeScale)), 2.5, dt);
    fog.near = THREE.MathUtils.damp(fog.near, (aloft ? 260 : 70) * day.hazeScale, 2.5, dt);
    fog.color.copy(day.haze);
    this.lights.sun.color.copy(day.lightColor);
    this.lights.sun.intensity = day.lightPower;
    this.lights.aim(day.light);
    // Under the lamps light comes from everywhere low: enough to see faces by.
    this.townGlow.intensity = night.lamps.value * 1.15;
    this.post.exposure = day.exposure;
    this.rain.update(dt, this.camera, day.rain, day.haze, !!this.player?.raised && this.player.position.y > 3);
    this.lampGlow();
    this.lightUp(here.x, here.z);
    this.boards?.update(here.x, here.z);
    if (this.shops) {
      if (this.dressed !== this.city.dressed) this.shops.refresh();
      this.dressed = this.city.dressed;
      this.shops.update(dt, here.x, here.z, day.hour);
      this.worship.update(here.x, here.z);
    }
    this.stops?.update(here.x, here.z);
    this.sea?.update(this.t, here.x, here.z);
    this.signals?.update(dt, here.x, here.z);
    if (this.pedestrians && this.hangouts) this.pedestrians.share = this.hangouts.share = outdoors(day.hour) * (1 - 0.6 * day.rain);
    this.hangouts?.update(dt, this.camera, here);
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
    // After the player has moved, so that a vehicle, its rider and the camera are all drawn where they are now.
    this.camera.updateMatrixWorld();
    this.traffic?.update(dt, this.onRoad(), this.camera, this.mode === 'intro' ? this.introLook : this.focus);
    // No cows at check-in.
    if (this.animals) this.animals.group.visible = !this.atTerminal(here.x, here.z);
    this.animals?.update(dt, this.t, this.camera, here);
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

  /** Where the viewer's character is, on foot or at the wheel. */
  private get focus() {
    return this.flight ? this.flightAt : this.aboard ? this.aboardAt : this.drive ? this.drive.position : this.player!.position;
  }

  private atTerminal(x: number, z: number) {
    return !!hall && Math.hypot(hall.m.elements[12] - x, hall.m.elements[14] - z) < 170;
  }

  /** Everyone drivers have to look out for. */
  private onRoad() {
    const list: Array<{ x: number; z: number }> = this.animals?.group.visible ? this.animals.positions : [];
    if (this.player && !this.drive && !this.aboard && this.player.position.y < 2) list.push(this.player.position);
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
    this.lift.update(dt, this.flight ? null : this.drive);
    if (this.flight) this.updateFlight(dt);
    else if (this.aboard) this.updateAboard(dt);
    else if (this.drive) this.updateDrive(dt);
    else {
      this.follow.applyInput(this.input.consumeDrag(), this.input.consumeZoom());
      if (!this.ui.cardOpen && !this.map.open && !this.ui.helpOpen && !this.travelling) player.update(dt, this.input, this.follow);
      else player.character.update(dt, 0);
      this.traffic!.resolve(player.position, 0.35);
      const tall = this.dressing ? 0.95 : 1.4;
      this.follow.target.copy(player.position).add(new THREE.Vector3(0, tall, 0));
      if (this.dressing) {
        // Swing round to the front, close enough to see the clothes; drag still turns.
        this.follow.settleTo(player.object.rotation.y + 0.45, 0.06, 3.1, dt);
      }
      this.follow.update(dt);
      this.setLens(this.fov, 0.3, dt);
      this.post.speed = THREE.MathUtils.damp(this.post.speed, 0, 4, dt);
      // Keys alone are enough to get about: the view swings round behind whoever is walking.
      const keys = this.input.keys;
      if (player.speed > 0.5 && !this.dressing && ['KeyW', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].some((k) => keys.has(k))) this.follow.trail(player.object.rotation.y, 1.3, dt);
      // Under a station roof the camera keeps close.
      this.follow.limit = player.raised && player.position.y > 2 ? 3.7 : Infinity;
      const next = this.ui.cardOpen ? null : this.choice(dt);
      this.ui.setRide(next ? 'near' : 'away', next?.label ?? '');
    }
    this.lights.follow(this.focus);
    this.greetings?.update(dt, player.position, player.object.rotation.y, player.speed, !this.flight && !this.aboard && !this.drive);

    // Who's within saying-hi distance?
    let best: Npc | null = null;
    let bestD = MEET_RADIUS;
    for (const npc of this.npcs) {
      const d = npc.position.distanceTo(this.focus);
      if (d < bestD && !npc.riding) {
        best = npc;
        bestD = d;
      }
    }
    this.nearest = best;
    this.ui.showPrompt(best && !this.flight && !this.aboard && !(best.riding || this.lift.near) ? best.person.name : null);
    this.ui.setGreet(!this.flight && !this.aboard && !this.drive);
    this.ui.setOffer(this.flight || this.aboard ? null : this.lift.rider ? `Drop off ${this.lift.rider.name}` : this.lift.near ? this.lift.near.name === 'them' ? 'Offer a ride' : `Offer ${this.lift.near.name} a ride` : null);
    this.ui.setKeys(this.flight ? 'sky' : this.aboard ? 'aboard' : this.drive ? (this.drive.twoWheels ? 'ride' : 'drive') : 'walk', this.input.keys);
    if (this.pendingMeet && this.pendingMeet.position.distanceTo(this.focus) < 2.8) {
      this.meet(this.pendingMeet);
      this.pendingMeet = null;
      player.setWalkTarget(null);
    }
    // Walk away and the card closes.
    if (this.talkingTo && this.talkingTo.position.distanceTo(this.focus) > MEET_RADIUS + 2) this.ui.closeCard();

    const f = this.focus;
    if (this.frames % 12 === 0) this.ui.setWhere(this.areaAt(f.x, f.z), this.streetAt(f.x, f.z));
    this.listen(dt);
    if (this.drive && this.lift.rider && !this.flight) {
      const { to } = this.lift.rider;
      if (Math.hypot(to.x - f.x, to.z - f.z) < (to.size ?? 20) + 45 && Math.abs(this.drive.speed) < 0.6) this.dropPassenger(true);
    }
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
    const { camera, traffic } = this;
    const f = this.focus;
    const dir = camera.getWorldDirection(this.eye);
    const heading = this.flight ? Math.atan2(dir.x, dir.z) : this.drive ? this.drive.pose.heading : this.player!.object.rotation.y;
    return {
      me: { x: f.x, z: f.z, heading },
      view: Math.atan2(dir.x, dir.z),
      vehicles: traffic!.vehicles.filter((v) => v !== this.drive?.vehicle && !v.own && !v.parked).map((v) => ({ ...traffic!.place(v), length: traffic!.fleet(v).length, kind: v.kind })),
      scooty: this.drive?.vehicle.own ? null : { x: traffic!.mine.free!.x, z: traffic!.mine.free!.z },
      people: this.npcs.filter((n) => !n.riding).map((n) => ({ id: n.person.id, name: n.person.name, role: n.person.role, met: this.met.has(n.person.id), x: n.position.x, z: n.position.z })),
    };
  }

  private nearVehicle() {
    const v = this.player!.position.y < 1.5 ? this.traffic!.within(this.player!.position, 1.9) : null;
    return v?.kind === 'bus' && !v.free ? null : v;
  }

  private waited = 0;
  /** What the main button would do here and now. */
  private choice(dt = 0): { label: string; run: () => void } | null {
    const p = this.player!.position;
    if (p.y > 0.9) {
      const train = this.metro.boardable(p.x, p.y, p.z);
      if (train) return { label: 'Board the train', run: () => this.boardTrain(train) };
      if (p.y > 3) return null;
    }
    if (hall && this.eye.copy(hall.gate).applyMatrix4(hall.m).setY(p.y).distanceTo(p) < 5) return { label: 'Fly over Chennai', run: () => this.boardPlane() };
    const traffic = this.traffic!;
    const bus = traffic.vehicles.find((v) => {
      if (v.kind !== 'bus' || v.free || v.d < 0 || v.v > 0.6) return false;
      const q = traffic.place(v);
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      return Math.abs(dx * Math.sin(q.heading) + dz * Math.cos(q.heading)) < 7 && Math.abs(dx * Math.cos(q.heading) - dz * Math.sin(q.heading)) < 5;
    });
    if (bus) return { label: bus.route ? `Get on the ${bus.route.no} to ${bus.route.to}` : 'Get on the bus', run: () => this.boardBus(bus) };
    // Waiting at a stop brings a bus before long.
    const stop = this.stops.nearest(p.x, p.z, 9);
    this.waited = stop ? this.waited + dt : 0;
    if (stop && this.waited > 2.5) {
      this.waited = -14;
      const due = traffic.summon(stop) ? traffic.comingTo(stop)?.route : undefined;
      this.ui.toast(due ? `${stop.name}: ${due.no} to ${due.to} is coming` : due === null ? `${stop.name}: a bus is on its way` : `${stop.name}: ${stop.lines.length ? `buses ${stop.lines.slice(0, 5).join(', ')}` : 'buses pass here'}`);
    }
    const v = this.nearVehicle();
    if (v) return { label: v.own ? `${twoWheels(v.kind) ? 'Ride' : 'Drive'} your ${GARAGE[v.kind]?.name ?? HANDLING[v.kind].name}` : `Take the ${HANDLING[v.kind].name}`, run: () => this.takeVehicle(v) };
    const s = this.metro.entrance(p.x, p.z);
    if (s) return {
      label: `Take the metro from ${s.name}`,
      run: () => {
        const t = this.metro.hail(s);
        if (t) this.boardTrain(t);
      },
    };
    return null;
  }

  // --- riding as a passenger ----------------------------------------------------------------------------------------

  private boardBus(bus: Vehicle) {
    bus.boarded = true;
    bus.held = Math.min(bus.held ?? 0, 6);
    this.aboard = { bus, wish: false };
    this.embark(12.5);
    this.sound.doors(false);
    this.sound.startEngine('bus');
    this.ui.toast(bus.route ? `${bus.route.no} to ${bus.route.to}. Ticket, ticket…` : 'Vaanga, vaanga! Ticket, ticket…');
  }

  private boardTrain(train: Train) {
    this.aboard = { train, wish: false, from: this.t };
    this.embark(24);
    this.sound.doors(true);
    const st = this.metro.state(train);
    this.ui.toast(`${st.line.name}`);
  }

  /** A sightseeing flight: out over the western suburbs, round by the north, down the shore and home. */
  private boardPlane() {
    this.voice.hush();
    const plane = this.airport.board();
    this.aboard = { plane, from: this.t, told: '' };
    this.embark(64);
    this.follow.pitch = 0.12;
    const f = this.airport.flight(plane);
    this.voice.say(SAY.cabin(`Welcome aboard this ${LIVERIES[f.livery].name} flight. Please fasten your seat belt.`, 'வணக்கம். உங்கள் இருக்கை பட்டையை அணிந்துகொள்ளவும்.'));
  }

  private updatePlane(dt: number, a: { plane: number; from: number; told: string }) {
    const p: PlanePose = this.airport.state(a.plane);
    this.aboardAt.set(p.x, p.y, p.z);
    const over = this.areaAt(p.x, p.z);
    this.ui.setRide('riding', p.phase === 'tour' ? 'Land now' : p.phase === 'approach' || p.phase === 'landing' ? 'Landing…' : 'Taking off…', 'aboard');
    this.ui.setAboard(p.phase === 'tour' ? `Over ${over}` : p.phase === 'approach' ? 'Coming in to land' : p.phase === 'landing' ? 'Welcome to Chennai' : 'Take-off');
    this.ui.setSpeed(p.speed * 3.6, 330);
    if (p.phase === 'approach' && a.told !== 'land') {
      a.told = 'land';
      this.voice.say(SAY.cabin('We will be landing in Chennai shortly. Please return to your seat.', 'இன்னும் சிறிது நேரத்தில் சென்னையில் தரையிறங்க உள்ளோம்.'));
    }
    const drag = this.input.consumeDrag();
    const zoom = this.input.consumeZoom();
    if (this.firstPerson) {
      // From a window seat ahead of the wing.
      this.glance(drag, false, dt);
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(p.pitch, p.heading, p.roll, 'YXZ'));
      this.camera.position.set(-2.3, 4.2, -3).applyMatrix4(m).add(this.aboardAt);
      this.camera.rotation.set(-0.16 + this.look.pitch, p.heading + Math.PI / 2 + this.look.yaw, p.roll * 0.7, 'YXZ');
      this.setLens(this.fov + 8, 0.3, dt);
    } else {
      this.follow.applyInput(drag, zoom);
      this.follow.trail(p.heading + 0.55, 0.9, dt);
      this.follow.target.copy(this.aboardAt).add(new THREE.Vector3(-Math.sin(p.heading) * 14, 4, -Math.cos(p.heading) * 14));
      this.follow.update(dt, 90);
      this.setLens(this.fov, 0.3, dt);
    }
    if (p.phase === 'taxi' && this.t - a.from > 40) this.getDown(true);
  }

  // --- announcements ------------------------------------------------------------------------------------------------

  private callIn = 0;
  private boardsIn = 0;
  private hallNear = false;
  /** What the loudspeakers around one have to say. */
  private announce(dt: number) {
    if (!this.voice || this.mode !== 'play' || this.travelling) return;
    this.voice.update();
    if (hall && (this.boardsIn -= dt) < 0) {
      this.boardsIn = 4;
      const h = this.eye.set(0, 0, -hall.d / 2).applyMatrix4(hall.m).distanceTo(this.focus);
      this.hallNear = h < 75 && !this.aboard;
      if (h < 220) this.writeBoards();
    }
    if ((this.callIn -= dt) > 0) return;
    this.callIn = 0.6;
    const a = this.aboard;
    if (a) {
      if ('train' in a) {
        const s = this.metro.state(a.train);
        if (s.at) this.voice.say(SAY.aboardHere(s.at.name));
        else if (s.next && s.speed > 6 && this.t - a.from > 6) this.voice.say(SAY.aboardNext(s.next.name));
      } else if ('bus' in a) {
        const next = a.bus.stop ? null : this.traffic!.nextStop(a.bus);
        if (next && a.bus.v > 2) this.voice.say(SAY.busNext(next.name));
      }
      return;
    }
    if (this.flight || this.drive) return;
    const p = this.focus;
    const s = this.metro.stationAt(p.x, p.y, p.z);
    if (s) {
      const due = this.metro.due(s);
      const rail = this.metro.onGround(s);
      for (const d of due) {
        if (rail) {
          if (d.left < 130 && !d.here) return this.voice.say(SAY.railNext(d.to, d.way > 0 ? 1 : 2, Math.floor(d.left / 60), s.name));
        } else if (d.here) return this.voice.say(SAY.metroHere(d.to, s.name));
        else if (d.left < 22) return this.voice.say(SAY.metroNext(d.to, s.name));
      }
      if (rail) this.voice.say(SAY.railSafe(s.name));
      return;
    }
    if (this.hallNear) {
      const out = this.airport.departures().filter((d) => d.phase === 'parked');
      const soon = out[0];
      const name = (f: { livery: string }) => LIVERIES[f.livery].name;
      if (soon && soon.left < 420) return this.voice.say(SAY.lastCall(name(soon.f), soon.f.city, soon.f.bay));
      if (out[1]) this.voice.say(SAY.boarding(name(out[1].f), out[1].f.city, out[1].f.bay));
      const landed = this.airport.arrivals().at(-1);
      if (landed && landed.left > 770) this.voice.say(SAY.landed(name(landed.f), landed.f.city, (landed.f.no % 4) + 1));
      this.voice.say(SAY.bags());
    }
  }

  private writeBoards() {
    const at = (seconds: number) => {
      const h = (((this.daylight.hour + seconds / 60) % 24) + 24) % 24;
      return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
    };
    // A second at the airport stands for a minute on its boards.
    const row = (f: { livery: string; city: string; bay: string }, left: number, gate: string, note: string) => ({ airline: LIVERIES[f.livery].name, city: f.city, time: at(left / 7), gate, note });
    showFlights([
      this.airport.departures().map(({ f, left, phase }) => row(f, left, f.bay, phase !== 'parked' ? 'Departed' : left < 420 ? 'Last call' : left < 520 ? 'Boarding' : 'On time')),
      this.airport.arrivals().map(({ f, left }) => row(f, left, String((f.no % 4) + 1), left > 700 ? 'Landed' : left < 90 ? 'Landing' : 'On time')),
    ]);
  }

  // --- greeting people ----------------------------------------------------------------------------------------------

  /** Waves at whoever is about; palms together for someone close. */
  private greet(only?: ReturnType<Greetings['under']>) {
    if (!this.greetings || !this.player || this.flight || this.aboard || this.drive) return;
    this.player.setWalkTarget(null);
    this.greetings.greet(this.player.character, only ?? undefined);
  }

  private embark(distance: number) {
    const p = this.player!;
    p.setWalkTarget(null);
    this.pendingMeet = null;
    p.object.visible = false;
    this.follow.limit = Infinity;
    this.follow.distance = distance;
    this.follow.pitch = 0.16;
    this.firstPerson = false;
    this.look.yaw = this.look.pitch = 0;
    this.aboardAt.copy(p.position);
  }

  private disembark(x: number, z: number, heading: number, y: number | null) {
    const p = this.player!;
    if (this.aboard && 'bus' in this.aboard) {
      this.aboard.bus.boarded = this.aboard.bus.halt = false;
      this.sound.stopEngine();
      this.sound.doors(false);
    } else this.sound.doors(true);
    this.voice.hush();
    this.aboard = null;
    p.object.visible = true;
    p.teleport(x, z, heading, y);
    this.firstPerson = false;
    this.follow.distance = 5.6;
    this.follow.yaw = heading + Math.PI;
    this.follow.target.copy(p.position).add(new THREE.Vector3(0, 1.4, 0));
    this.follow.snap();
  }

  private updateAboard(dt: number) {
    const a = this.aboard!;
    if ('plane' in a) return this.updatePlane(dt, a);
    let heading: number;
    let speed: number;
    let label: string;
    let where: string | null = null;
    const front = this.eye;
    let tall = 2;
    if ('bus' in a) {
      const v = a.bus;
      const p = this.traffic!.place(v);
      this.aboardAt.set(p.x, 0, p.z);
      heading = p.heading;
      speed = v.v;
      const next = this.traffic!.nextStop(v);
      where = v.stop ? v.stop.name : next ? `Next stop: ${next.name}` : null;
      label = v.stop || v.v < 0.3 ? 'Get off here' : a.wish ? 'Stopping…' : next ? 'Get off at the next stop' : 'Ask to stop';
      const L = this.traffic!.fleet(v).length / 2;
      front.set(p.x + Math.sin(heading) * (L + 0.12), 2.15, p.z + Math.cos(heading) * (L + 0.12));
      this.sound.setEngine(Math.min(1, (v.v / v.top) * 0.9 + 0.08), Math.max(0, v.a / 2));
      if (a.wish && !next) v.halt = true;
      if (a.wish && v.v < 0.2 && (v.stop || v.halt)) return this.getDown();
      // The bus left the map or the road ran out.
      if (v.d < 0) return this.getDown();
    } else {
      const s = this.metro.state(a.train);
      this.aboardAt.set(s.x, s.y, s.z);
      heading = s.heading;
      speed = s.speed;
      const under = s.y < 0.2;
      where = s.at ? `${s.at.name}${under ? ' (underground)' : ''}` : s.next ? `Next: ${s.next.name}` : null;
      label = s.at ? 'Get off here' : a.wish ? 'Getting off at the next station' : 'Get off at the next station';
      const L = s.line.ground ? 95 : 44;
      front.set(s.x + Math.sin(heading) * L, s.y + 2.7, s.z + Math.cos(heading) * L);
      if (a.wish && s.at && this.t - a.from > 3) return this.getDown();
      if (!s.at && !s.next) a.wish = false;
      if (under) {
        // In the tunnels one follows the line from above the streets.
        this.aboardAt.y = 0;
        tall = 16;
        front.y = 30;
      }
    }
    this.ui.setRide('riding', label, 'aboard');
    this.ui.setAboard(where);
    this.ui.setSpeed(speed * 3.6, 90);
    const drag = this.input.consumeDrag();
    const zoom = this.input.consumeZoom();
    this.post.speed = THREE.MathUtils.damp(this.post.speed, 0, 3, dt);
    if (this.firstPerson) {
      this.glance(drag, false, dt);
      this.camera.position.copy(front);
      this.camera.rotation.set(-0.05 + this.look.pitch, heading + Math.PI + this.look.yaw, 0, 'YXZ');
      this.setLens(this.fov + 12, 0.3, dt);
    } else {
      this.follow.applyInput(drag, zoom);
      this.follow.trail(heading + ('train' in a ? 0.5 : 0.25), 1.4, dt);
      this.follow.target.copy(this.aboardAt).add(new THREE.Vector3(0, tall, 0));
      this.follow.update(dt, 14);
      this.setLens(this.fov, 0.3, dt);
    }
  }

  /** Off the bus or train, now if it stands still, otherwise at the next chance. */
  private getDown(force = false) {
    const a = this.aboard;
    if (!a) return;
    if ('plane' in a) {
      if (!force) return this.airport.shorten();
      const h = hall!;
      const q = new THREE.Vector3(0, 0, -5).applyMatrix4(h.m);
      this.disembark(q.x, q.z, Math.atan2(h.m.elements[8], h.m.elements[10]), null);
      this.ui.setAboard(null);
      this.ui.toast('Chennai International Airport');
      return;
    }
    if ('bus' in a) {
      const v = a.bus;
      if (v.v > 0.3 && v.d >= 0 && !force) {
        a.wish = true;
        return;
      }
      const p = this.traffic!.place(v);
      const at = v.stop ?? { x: p.x + Math.cos(p.heading) * 2.6, z: p.z - Math.sin(p.heading) * 2.6 };
      const spot = this.freeSpot(at.x, at.z, 0.4);
      this.disembark(spot.x, spot.z, p.heading, null);
    } else {
      const s = this.metro.state(a.train);
      const at = s.at ?? (force ? s.next : null);
      if (!at) {
        a.wish = true;
        return;
      }
      const e = this.metro.exit(at, a.train);
      if (e.y === null) {
        const spot = this.freeSpot(e.x, e.z, 0.5);
        this.disembark(spot.x, spot.z, e.heading, null);
      } else this.disembark(e.x, e.z, e.heading, e.y);
      this.ui.toast(at.name);
    }
    this.ui.setAboard(null);
  }

  /** Gets off, out or down from anything at once. */
  private leaveRide() {
    if (this.aboard) this.getDown(true);
    if (this.drive) this.getOff();
  }

  // --- lifts --------------------------------------------------------------------------------------------------------

  /** The second button: ask someone aboard, or set them down. */
  private offer() {
    if (!this.drive || this.flight || this.map.open) return;
    if (this.lift.rider) return this.dropPassenger(false);
    const to = this.lift.near ? this.lift.ask(this.drive) : null;
    if (to) {
      this.map.setTarget({ x: to.x, z: to.z });
      this.ui.toast(`Taking them to ${to.name}`);
    }
  }

  private dropPassenger(there: boolean) {
    if (!this.lift.rider || !this.drive) return;
    this.lift.drop(this.drive, this.scene, there);
    this.map.setTarget(null);
  }

  // --- sky view -----------------------------------------------------------------------------------------------------

  private flightAt = new THREE.Vector3();

  private toggleSky() {
    if (this.mode !== 'play' || this.travelling || this.map.open) return;
    if (this.flight) return this.land(false);
    const f = this.focus;
    this.flight = { x: f.x, z: f.z, h: 190, yaw: this.follow.yaw, pitch: 0.62, rise: 0 };
    this.flightAt.copy(f);
    this.ui.closeCard();
    this.ui.toast('Sky view');
    document.body.classList.add('sky');
  }

  /** Comes back down: to where one was, or to the spot below. */
  private land(here: boolean) {
    const f = this.flight!;
    this.flight = null;
    document.body.classList.remove('sky');
    if (here) {
      const { x, z } = this.flightAt;
      const area = this.areaAt(x, z);
      void f;
      void this.arrive(x, z, f.yaw + Math.PI, area);
      return;
    }
    this.camera.near = 0.3;
    this.camera.updateProjectionMatrix();
    this.follow.snap();
  }

  private updateFlight(dt: number) {
    const f = this.flight!;
    const ease = 1 - Math.exp(-dt * 2.2);
    f.rise += (1 - f.rise) * ease;
    const drag = this.input.consumeDrag();
    f.yaw -= drag.x * 0.0045;
    f.pitch = THREE.MathUtils.clamp(f.pitch + drag.y * 0.003, 0.18, 1.45);
    f.h = THREE.MathUtils.clamp(f.h * this.input.consumeZoom(), 45, 650);
    const k = this.input.keys;
    const go = this.input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) + this.input.stick.y;
    const side = this.input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + this.input.stick.x;
    const v = f.h * (k.has('ShiftLeft') || k.has('ShiftRight') ? 1.3 : 0.55) * dt;
    const [sin, cos] = [Math.sin(f.yaw), Math.cos(f.yaw)];
    const [x0, z0, x1, z1] = this.geo.meta.bounds;
    f.x = THREE.MathUtils.clamp(f.x + (-sin * go + cos * side) * v, x0 + 50, x1 - 50);
    f.z = THREE.MathUtils.clamp(f.z + (-cos * go - sin * side) * v, z0 + 50, z1 - 50);
    if (k.has('Space')) f.h = Math.min(650, f.h * (1 + dt));
    this.flightAt.set(f.x, 0, f.z);
    const h = 3 + (f.h - 3) * f.rise;
    const back = h / Math.tan(f.pitch);
    this.eye.set(f.x + sin * back, h, f.z + cos * back);
    this.camera.position.lerp(this.eye, 1 - Math.exp(-dt * 9));
    this.camera.lookAt(f.x, 0, f.z);
    // The higher, the further the near plane: thin layers of ground stay apart in the depth buffer.
    this.setLens(this.fov, Math.max(0.3, Math.round(h * 0.2)), dt);
    this.post.speed = THREE.MathUtils.damp(this.post.speed, 0, 4, dt);
    this.ui.setRide('riding', `Land here`, 'sky');
  }

  // --- time and weather ---------------------------------------------------------------------------------------------

  private setHour(h: number) {
    this.live = false;
    this.daylight.hour = h;
  }

  private async setWeather(w: Weather | 'live') {
    this.live = w === 'live';
    if (w !== 'live') {
      this.daylight.weather = w;
      return;
    }
    this.daylight.hour = chennaiNow().hour;
    this.ui.setHour(this.daylight.hour);
    try {
      const { weather, text } = await liveWeather();
      if (!this.live) return;
      this.daylight.weather = weather;
      this.ui.toast(`Chennai now: ${text}`);
    } catch {
      this.ui.toast('Live weather is not available');
    }
  }

  /** Lamps, shop lights and signs come up as it gets dark. */
  /** Shops that are open and places of worship at their hours, for the people who go there. */
  private *lively(x: number, z: number, reach: number) {
    if (this.shops) yield* this.shops.stands(x, z, reach);
    if (this.metro) yield* this.metro.waiters(x, z, reach);
    yield* travellers(x, z, reach);
    yield* this.worship.stands(x, z, reach, this.daylight.hour);
  }

  private lampGlow() {
    const on = night.lamps.value;
    const set = (m: THREE.Material, v: number) => ((m as THREE.MeshStandardMaterial).emissiveIntensity = v);
    set(this.materials.lamp, 0.35 + on * 5.5);
    set(this.materials.glow, 1.6 + on * 4.5);
    set(this.materials.shop, 0.1 + on * 0.95);
    set(this.materials.signs, 0.04 + on * 0.75);
    if (this.boards) set(this.boards.mesh.material as THREE.Material, 0.04 + on * 0.95);
  }

  private lightUp(x: number, z: number) {
    if (night.lamps.value <= 0 || !this.city) return;
    const v = this.city.greenery.version;
    if (Math.hypot(x - this.lampsAt.x, z - this.lampsAt.z) < 24 && this.lampsAt.version === v) return;
    this.lampsAt = { x, z, version: v };
    const at = this.lampMap.draw(x, z, this.city.greenery.lampLights());
    night.lampAt.value.set(at.x, at.z, this.lampMap.size);
  }

  // --- sound --------------------------------------------------------------------------------------------------------

  private trainNear: { d: number; v: number } | null = null;
  private listen(dt: number) {
    const f = this.focus;
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    if (this.frames % 10 === 0) this.trainNear = this.metro.nearestTrain(f.x, f.z);
    const mine = this.drive?.vehicle ?? (this.aboard && 'bus' in this.aboard ? this.aboard.bus : null);
    const near = this.traffic!.vehicles.filter((v) => v !== mine && !v.free && v.d >= 0 && Math.abs(v.x - f.x) + Math.abs(v.z - f.z) < 75);
    let temple = Infinity;
    for (const m of this.geo.meta.landmarks) if (m.icon === '🛕') temple = Math.min(temple, Math.hypot(m.x - f.x, m.z - f.z) - (m.size ?? 30));
    const busy = near.reduce((n, v) => n + (v.v > 1 ? 1 : 0), 0);
    this.sound.around({
      sea: THREE.MathUtils.smoothstep(f.x - this.geo.coast(f.z), -230, -15) * (this.flight ? 0.3 : 1), speed: this.drive ? Math.abs(this.drive.speed) : this.flight ? 7 : 0,
      x: f.x, y: this.flight ? this.flight.h * 0.35 : f.y, z: f.z, heading: Math.atan2(dir.x, dir.z), traffic: near, train: this.trainNear, plane: this.airport.nearest(f.x, f.y, f.z), temple: Math.max(0, temple), quiet: Math.max(0, 1 - busy / 7) * (this.flight ? 0.4 : 1) * (this.daylight.height > -2 ? 1 : 0) * (1 - this.daylight.rain), rain: this.daylight.rain, crickets: this.daylight.height < -4 ? 1 - this.daylight.rain : 0,
    }, dt);
  }

  private horn() {
    if (this.drive) this.sound.horn(engineOf(this.drive.vehicle.kind));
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
    // Scooters have no gears to change: the note just rises.
    this.sound.setEngine(d.twoWheels ? Math.min(1, 0.06 + speed / h.top * 0.75 + d.throttle * 0.12) : Math.min(1, 0.12 + (g - gear) * 0.55 + gear * 0.1), d.throttle);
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
      this.camera.rotation.set((d.vehicle.kind === 'auto' ? -0.24 : d.twoWheels ? -0.45 : -0.06) + this.look.pitch + d.pose.pitch * 0.5, d.pose.heading + Math.PI + this.look.yaw + d.pose.steer * 0.2, -d.pose.roll * 0.6, 'YXZ');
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
    if (this.mode !== 'play' || !this.player || this.map.open || this.travelling) return;
    if (this.flight) return this.land(true);
    if (this.aboard) return this.getDown();
    if (this.drive) this.getOff();
    else this.choice()?.run();
    this.look.yaw = this.look.pitch = 0;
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
    this.sound.startEngine(engineOf(v.kind));
    this.ui.setRide('riding', twoWheels(v.kind) ? 'Get off' : 'Get out', 'drive');
  }

  private getOff() {
    const player = this.player!;
    const d = this.drive!;
    if (this.lift.rider) this.dropPassenger(false);
    const root = player.character.root;
    const { x, z } = d.leave();
    const { heading } = d.pose;
    this.scene.remove(d.carrier);
    this.drive = null;
    this.sound.stopEngine();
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
    if ((!this.drive && !this.aboard) || this.flight) return;
    this.firstPerson = !this.firstPerson;
    this.look.yaw = this.look.pitch = 0;
    if (!this.firstPerson && this.drive) {
      this.follow.yaw = this.drive.pose.heading + Math.PI;
      this.follow.target.copy(this.focus).add(new THREE.Vector3(0, this.drive.h.height, 0));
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
    else if (code === 'KeyC') this.toggleSky();
    else if (code === 'KeyT') this.ui.toggleDay();
    else if (code === 'KeyR') this.offer();
    else if (code === 'KeyG') this.greet();
    else if (code === 'KeyH') this.horn();
    else if (code === 'KeyF') this.toggleRide();
    else if (code === 'KeyV') this.toggleView();
    else if (code === 'KeyE' && !this.flight && !this.aboard && this.nearest && !this.ui.cardOpen) this.meet(this.nearest);
    else if (code === 'Escape') this.ui.closeCard();
  }

  private handleClick(ndc: THREE.Vector2) {
    if (this.mode !== 'play' || !this.player || this.flight || this.aboard) return;
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.npcs.map((n) => n.hit), false);
    if (hits.length) {
      const npc = hits[0].object.userData.npc as Npc;
      if (npc.position.distanceTo(this.focus) < MEET_RADIUS) this.meet(npc);
      else if (!this.drive) {
        this.pendingMeet = npc;
        this.player.setWalkTarget(npc.position);
      }
      return;
    }
    if (this.drive) return;
    // A tap on anyone else says hello.
    const someone = this.greetings?.under(this.raycaster.ray);
    if (someone) return this.greet(someone);
    const ground = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.player.position.y), ground)) {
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
        npc.character.vanakkam();
        if (!this.drive) this.player?.character.vanakkam();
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
    if (!npc || !this.player || npc.riding) return;
    this.leaveRide();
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
    const v = this.traffic!.vehicles.filter((o) => o.kind !== 'bus' && !o.own && o.d >= 0).reduce((a, b) => (gap(b) < gap(a) ? b : a));
    v.v = 0;
    const p = this.traffic!.place(v);
    const off = this.traffic!.halfWidth(v) + 0.6;
    player.teleport(p.x + Math.cos(p.heading) * off, p.z - Math.sin(p.heading) * off, p.heading);
    this.pendingMeet = null;
  }

  /** For automated checks: stands on the platform of the nearest working station as a train pulls in, or at the nearest bus stop. */
  standAt(what: 'platform' | 'stop' | 'gate' | 'climb' | 'land' | 'halt' | 'person'): string {
    const p = this.player!;
    if (what === 'gate') {
      const g = hall!.gate.clone().applyMatrix4(hall!.m);
      p.teleport(g.x, g.z, 0);
      return 'gate';
    }
    if (what === 'climb') {
      if (this.aboard && 'plane' in this.aboard) this.airport.liftOff(this.aboard.plane);
      return 'climb';
    }
    if (what === 'land') {
      if (this.aboard && 'plane' in this.aboard) {
        this.aboard.from -= 100;
        this.airport.finish(this.aboard.plane);
      }
      return 'landed';
    }
    if (what === 'person') {
      const h = this.greetings!.someone(p.position)!;
      const [q, t] = [h.root.position, h.root.rotation.y];
      p.teleport(q.x + Math.sin(t) * 2, q.z + Math.cos(t) * 2, t + Math.PI, q.y);
      return 'person';
    }
    if (what === 'halt') {
      const s = this.geo.meta.metro.stations.filter((q) => this.metro.onGround(q)).reduce((a, q) => (Math.hypot(q.x - p.position.x, q.z - p.position.z) < Math.hypot(a.x - p.position.x, a.z - p.position.z) ? q : a));
      const e = this.metro.exit(s, this.metro.hail(s)!);
      p.teleport(e.x, e.z, e.heading, e.y);
      return s.name;
    }
    if (what === 'stop') {
      const s = this.stops.nearest(p.position.x, p.position.z, 1e6)!;
      p.teleport(s.x + Math.sin(s.heading) * 3.4, s.z + Math.cos(s.heading) * 3.4, s.heading);
      return s.name;
    }
    const s = this.geo.meta.metro.stations.filter((q) => q.open && q.h > 5).reduce((a, q) => (Math.hypot(q.x - p.position.x, q.z - p.position.z) < Math.hypot(a.x - p.position.x, a.z - p.position.z) ? q : a));
    const t = this.metro.hail(s)!;
    const e = this.metro.exit(s, t);
    p.teleport(e.x, e.z, e.heading, e.y);
    return s.name;
  }

  /** Read-only state for automated checks. */
  snapshot() {
    const p = this.player ? this.focus : this.spawn;
    return { mode: this.mode, travelling: this.travelling, area: this.city ? this.areaAt(p.x, p.z) : '', outfit: this.outfit.id, driving: this.drive?.vehicle.kind ?? null, aboard: this.aboard ? ('bus' in this.aboard ? 'bus' : 'plane' in this.aboard ? 'plane' : 'train') : null, line: this.aboard && 'bus' in this.aboard ? (this.aboard.bus.route?.no ?? null) : null, said: this.voice?.last ?? '', greeted: this.greetings?.answered ?? 0, buses: this.traffic?.vehicles.filter((v) => v.route).map((v) => `${v.route!.no} to ${v.route!.to}`) ?? [], sky: !!this.flight, hour: this.daylight.hour, weather: this.daylight.weather, lamps: night.lamps.value, mine: this.traffic?.mine.kind, hanging: this.hangouts?.count ?? 0, open: [...(this.shops?.stands(p.x, p.z, 90) ?? [])].length, worship: this.worship?.count ?? 0, passenger: this.lift?.rider?.name ?? null, y: this.player ? this.focus.y : 0, firstPerson: this.firstPerson, x: p.x, z: p.z, speed: (this.drive ?? this.player)?.speed ?? 0, lean: this.drive?.pose.roll ?? 0, distance: this.follow.distance, yaw: this.follow.yaw };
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
