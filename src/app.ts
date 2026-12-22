import * as THREE from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { COLORS, SEED, blockBounds, roadCenter } from './config';
import { FollowCamera, Input } from './core/controls';
import { isSoftwareRenderer } from './core/gpu';
import { Pacer, Post, type Quality } from './core/post';
import { PEOPLE, PLAYER_LOOK, type Person } from './data/people';
import { Bicycle } from './entities/bicycle';
import { HumanLibrary } from './entities/humans';
import { Npc } from './entities/npc';
import { Pedestrians } from './entities/pedestrians';
import { Player } from './entities/player';
import { Cows, Traffic } from './entities/traffic';
import { CityGenerator } from './world/city';
import { districtLabelAt } from './world/districts';
import { SKY_TURN, Sea, createLights, createSky, skyLight } from './world/environment';
import { createMaterials, windTime, type Materials } from './world/materials';
import { Signals } from './world/signals';
import { spotPosition } from './world/spots';
import { Surfaces } from './world/surfaces';
import { Joystick } from './ui/joystick';
import { UI } from './ui/ui';

type Mode = 'loading' | 'intro' | 'transition' | 'play';

const SPAWN = new THREE.Vector3(roadCenter(4) - 1, 0, -36);
const INTRO_LOOK = new THREE.Vector3(30, 4, -28);
const MEET_RADIUS = 4.5;
const RIDE_RADIUS = 2.6;
/** Where the bicycle waits: on its stand, a few steps from where you arrive. */
const BIKE_SPOT = { x: SPAWN.x + 1.5, z: SPAWN.z - 1.7, heading: 0.12 };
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
  private camera = new THREE.PerspectiveCamera(fovFor(innerWidth / innerHeight), innerWidth / innerHeight, 0.5, 2500);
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
  private bike?: Bicycle;
  private signals?: Signals;
  private riding = false;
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
  private waters: THREE.Mesh[] = [];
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

    this.scene.fog = new THREE.Fog(COLORS.fog, 40, 420);
    this.scene.add(createSky(this.surfaces.sky));
    this.follow = new FollowCamera(this.camera);
    this.input = new Input(stage);
    this.input.onClick = (ndc) => this.handleClick(ndc);
    this.input.onKey = (code) => this.handleKey(code);
    this.ui.onMetClick(() => this.openDirectory());
    this.ui.onPromptClick(() => this.nearest && !this.ui.cardOpen && this.meet(this.nearest));
    this.ui.onRide(() => this.toggleRide());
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
    const reserved = PEOPLE.map((p) => spotPosition(p.spot));
    reserved.push({ x: 11.4, z: -30, facing: 0 }, { x: BIKE_SPOT.x, z: BIKE_SPOT.z, facing: 0 }, { x: SPAWN.x, z: SPAWN.z, facing: 0 });
    const city = new CityGenerator(SEED, this.materials, reserved);
    this.scene.add(city.group);
    // Fetch the people models while the city is being generated.
    let peopleProgress = 0;
    const peopleReady = this.humans.preload(
      [PLAYER_LOOK.model, ...PEOPLE.map((p) => p.look.model), ...Pedestrians.models, ...Traffic.models],
      (f) => (peopleProgress = f),
    );
    peopleReady.catch(() => {}); // surfaced when awaited below

    const stages: Array<[string, () => void | Promise<void>]> = [
      ['Brewing the filter coffee…', async () => {
        this.lights.follow(INTRO_LOOK);
        const [light] = await Promise.all([skyLight(this.renderer), this.surfaces.ready]);
        this.scene.environment = light;
        this.scene.environmentRotation.y = SKY_TURN;
        this.scene.environmentIntensity = 1.05;
      }],
      ['Laying the roads…', () => city.roads()],
      ['Painting the houses…', () => city.blocks()],
      ['Raising the gopuram…', () => city.landmarks()],
      ['Planting coconut trees…', () => {
        city.beach();
        city.skyline();
        this.sea = new Sea();
        this.scene.add(this.sea.group);
      }],
      ['Inviting the people…', async () => {
        while (peopleProgress < 1) {
          this.ui.setProgress((stages.length - 2 + peopleProgress) / stages.length, 'Inviting the people…');
          if (await Promise.race([peopleReady.then(() => true), nextFrame().then(() => false)])) break;
        }
        await peopleReady;
        const { colliders, waters } = city.result();
        this.signals = new Signals(this.materials, colliders);
        const park = blockBounds(5, 4);
        this.cows = new Cows(SEED + 2, this.materials, [[150, 18], [146, -95], [park.cx, park.cz], [roadCenter(3), 40]]);
        this.traffic = new Traffic(SEED + 1, this.materials, this.humans, this.signals, this.lite ? 0.35 : COARSE ? 0.7 : 1);
        this.bike = new Bicycle(this.materials, colliders);
        this.bike.place(BIKE_SPOT.x, BIKE_SPOT.z, BIKE_SPOT.heading);
        this.bike.setRider(null);
        this.scene.add(this.signals.group, this.traffic.group, this.cows.group, this.bike.root);
        this.waters = waters;
        this.player = new Player(this.humans.create(PLAYER_LOOK), SPAWN, colliders);
        this.follow.colliders = colliders;
        this.scene.add(this.player.object);
        for (const p of PEOPLE) {
          const npc = new Npc(p, this.humans.create(p.look));
          npc.setMet(this.met.has(p.id));
          colliders.addCentered(npc.position.x, npc.position.z, 0.6, 0.6, 2);
          this.npcs.push(npc);
          this.scene.add(npc.object);
        }
        this.ui.setMet(this.metCount(), PEOPLE.length);
        this.pedestrians = new Pedestrians(this.humans, SEED + 3, this.lite ? 4 : COARSE ? 9 : 16, [[3, 2]]);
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
      await run();
    }
    this.ui.setProgress(1, 'Vanakkam!');
    await nextFrame();
  }

  private setMode(mode: Mode) {
    this.mode = mode;
    document.body.dataset.state = mode;
  }

  private beginTransition() {
    this.transition.t = 0;
    this.transition.fromPos.copy(this.camera.position);
    this.transition.fromLook.copy(INTRO_LOOK);
    this.follow.target.copy(this.player!.position).add(new THREE.Vector3(0, 1.4, 0));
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
    this.sea?.update(this.t);
    this.signals?.update(dt);
    this.traffic?.update(dt, this.onRoad(), this.camera);
    this.cows?.update(dt, this.t);
    this.pedestrians?.update(dt, this.mode === 'play' ? this.focus : null, this.camera);
    for (const w of this.waters) w.position.y = 0.08 + Math.sin(this.t * 0.8) * 0.02;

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

    if (this.lite) this.renderer.shadowMap.autoUpdate = this.frames++ % 6 === 0;
    if (REDUCED) this.post.speed = 0;
    this.post.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  /** Where the viewer's character is, on foot or on the bicycle. */
  private get focus() {
    return this.riding ? this.bike!.position : this.player!.position;
  }

  /** Everyone drivers have to look out for. */
  private onRoad() {
    const list: Array<{ x: number; z: number }> = this.cows ? this.cows.positions : [];
    if (this.player) list.push(this.focus);
    return list;
  }

  private updateIntroCamera() {
    const a = -0.9 + this.t * 0.03;
    const r = 62;
    this.camera.position.set(INTRO_LOOK.x + Math.cos(a) * r, 24 + Math.sin(this.t * 0.2) * 2, INTRO_LOOK.z + Math.sin(a) * r);
    this.camera.lookAt(INTRO_LOOK);
  }

  /** The opening flight: one continuous curve from the rooftops down into the street. */
  private updateTransition(dt: number) {
    const tr = this.transition;
    tr.t = Math.min(1, tr.t + dt / (REDUCED ? 0.2 : 3.8));
    const e = tr.t ** 3 * (tr.t * (tr.t * 6 - 15) + 10); // starts and lands at rest
    const to = this.follow.desired(new THREE.Vector3(), this.follow.target);
    const back = to.clone().sub(this.follow.target).setY(0).normalize();
    // Arrive along the street from behind, not through the rooftops.
    const via = to.clone().addScaledVector(back, 16).setY(20);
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
    if (this.riding) this.updateRide(dt);
    else {
      this.follow.applyInput(this.input.consumeDrag(), this.input.consumeZoom());
      if (!this.ui.cardOpen) player.update(dt, this.input, this.follow);
      else player.character.update(dt, 0);
      this.traffic!.resolve(player.position, 0.35);
      this.follow.target.copy(player.position).add(new THREE.Vector3(0, 1.4, 0));
      this.follow.update(dt);
      this.setLens(this.fov, 0.3, dt);
      this.post.speed = THREE.MathUtils.damp(this.post.speed, 0, 4, dt);
      this.ui.setRide(this.bike!.position.distanceTo(player.position) < RIDE_RADIUS && !this.ui.cardOpen ? 'near' : 'away');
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

    this.ui.setDistrict(districtLabelAt(this.focus.x, this.focus.z));
  }

  private updateRide(dt: number) {
    const bike = this.bike!;
    const { keys, stick } = this.input;
    let go = this.input.axis(['KeyS', 'ArrowDown', 'Space'], ['KeyW', 'ArrowUp']);
    let turn = this.input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    let sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const push = Math.hypot(stick.x, stick.y);
    if (push > 0) {
      go = stick.y > -0.35 ? Math.min(1, push * 1.1) : stick.y;
      turn = Math.sign(stick.x) * Math.abs(stick.x) ** 1.4;
      sprint = push >= 0.95 && stick.y > 0.5;
    }
    if (this.ui.cardOpen) [go, turn] = [-1, 0];
    bike.update(dt, go, turn, sprint);
    this.traffic!.resolve(bike.position, 0.45);
    this.player!.character.update(dt, 0);
    this.ui.setSpeed(bike.speed * 3.6);

    const drag = this.input.consumeDrag();
    const zoom = this.input.consumeZoom();
    const fast = THREE.MathUtils.smoothstep(bike.speed, 3.5, 9);
    this.post.speed = THREE.MathUtils.damp(this.post.speed, fast * (this.firstPerson ? 1 : 0.7), 3, dt);
    if (this.firstPerson) {
      // Glance around by dragging; the eyes drift back to the road.
      this.look.yaw = THREE.MathUtils.clamp(this.look.yaw - drag.x * 0.004, -1.9, 1.9);
      this.look.pitch = THREE.MathUtils.clamp(this.look.pitch - drag.y * 0.003, -0.7, 0.6);
      if (!drag.x && !drag.y && bike.speed > 0.5) {
        this.look.yaw = THREE.MathUtils.damp(this.look.yaw, 0, 1.2, dt);
        this.look.pitch = THREE.MathUtils.damp(this.look.pitch, 0, 1.2, dt);
      }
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

  private toggleRide() {
    const { bike, player } = this;
    if (this.mode !== 'play' || !bike || !player) return;
    const root = player.character.root;
    if (!this.riding) {
      if (bike.position.distanceTo(player.position) > RIDE_RADIUS) return;
      this.pendingMeet = null;
      player.setWalkTarget(null);
      bike.setRider(player.character);
      bike.carrier.add(root);
      root.position.set(0, 0, 0);
      root.rotation.set(0, 0, 0);
      this.riding = true;
      this.follow.yaw = this.follow.yaw % (Math.PI * 2);
      this.ui.setRide('riding');
    } else {
      this.riding = false;
      bike.setRider(null);
      bike.headless = false;
      this.scene.add(root);
      // Step off to the left, as one does.
      player.teleport(bike.position.x + Math.cos(bike.heading) * 0.75, bike.position.z - Math.sin(bike.heading) * 0.75, bike.heading);
      if (this.firstPerson) {
        this.follow.yaw = bike.heading + Math.PI;
        this.follow.target.copy(player.position).add(new THREE.Vector3(0, 1.4, 0));
        this.follow.snap();
        this.firstPerson = false;
      }
    }
  }

  private toggleView() {
    if (!this.riding) return;
    this.firstPerson = !this.firstPerson;
    this.bike!.headless = this.firstPerson;
    this.look.yaw = this.look.pitch = 0;
    if (!this.firstPerson) {
      this.follow.yaw = this.bike!.heading + Math.PI;
      this.follow.target.copy(this.bike!.position).add(new THREE.Vector3(0, 1.25, 0));
      this.follow.snap();
    }
  }

  // ---------------------------------------------------------------------------

  private handleKey(code: string) {
    if (this.mode !== 'play') return;
    if (code === 'KeyF') this.toggleRide();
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
      else if (!this.riding) {
        this.pendingMeet = npc;
        this.player.setWalkTarget(npc.position);
      }
      return;
    }
    if (this.riding) return;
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
      districtLabelAt(npc.position.x, npc.position.z),
      this.met.has(p.id),
      () => {
        npc.character.wave();
        if (!this.riding) this.player?.character.wave();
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
      this.npcs.map((n) => ({ person: n.person, area: districtLabelAt(n.position.x, n.position.z), met: this.met.has(n.person.id) })),
      (person) => this.goTo(person),
    );
  }

  /** Drop the player a couple of steps in front of someone, facing them. */
  private goTo(person: Person) {
    const npc = this.npcs.find((n) => n.person.id === person.id);
    if (!npc || !this.player) return;
    if (this.riding) this.toggleRide();
    const f = npc.baseFacing;
    const x = npc.position.x + Math.sin(f) * 2.4;
    const z = npc.position.z + Math.cos(f) * 2.4;
    const heading = f + Math.PI;
    this.player.teleport(x, z, heading);
    // Over the shoulder, so both faces are in view beside the card.
    this.follow.yaw = heading + Math.PI - 0.6;
    this.follow.pitch = 0.12;
    this.follow.distance = Math.min(this.follow.distance, 4.2);
    this.follow.target.copy(this.player.position).add(new THREE.Vector3(0, 1.4, 0));
    this.follow.snap();
    this.meet(npc);
  }

  /** Read-only state for automated checks. */
  snapshot() {
    const p = this.player ? this.focus : SPAWN;
    return { mode: this.mode, riding: this.riding, firstPerson: this.firstPerson, x: p.x, z: p.z, speed: (this.riding ? this.bike : this.player)?.speed ?? 0, lean: this.bike?.lean ?? 0, distance: this.follow.distance, yaw: this.follow.yaw };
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
