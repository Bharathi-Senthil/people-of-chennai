import * as THREE from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { COLORS, SEED, blockBounds, roadCenter } from './config';
import { FollowCamera, Input } from './core/controls';
import { isSoftwareRenderer } from './core/gpu';
import { PEOPLE, PLAYER_LOOK, type Person } from './data/people';
import { HumanLibrary } from './entities/humans';
import { Npc } from './entities/npc';
import { Pedestrians } from './entities/pedestrians';
import { Player } from './entities/player';
import { Cows, Traffic } from './entities/traffic';
import { CityGenerator } from './world/city';
import { districtLabelAt } from './world/districts';
import { Sea, createLights, createSky } from './world/environment';
import { addReflections, createMaterials, windTime } from './world/materials';
import { spotPosition } from './world/spots';
import { Joystick } from './ui/joystick';
import { UI } from './ui/ui';

type Mode = 'loading' | 'intro' | 'transition' | 'play';

const SPAWN = new THREE.Vector3(roadCenter(4) - 1, 0, -36);
const INTRO_LOOK = new THREE.Vector3(30, 4, -28);
const MEET_RADIUS = 4.5;
const MET_KEY = 'poc.met';

/** Phones and tablets: show the thumb-stick and spend less on pixels and shadows. */
const COARSE = matchMedia('(pointer: coarse)').matches;

/** Portrait phones get a taller view so the street ahead isn't cropped away. */
const fovFor = (aspect: number) => (aspect < 1 ? 50 + Math.min(14, (1 - aspect) * 25) : 50);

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
  private materials = createMaterials();
  private lights = createLights(this.scene, COARSE ? 1024 : 2048);

  private mode: Mode = 'loading';
  private t = 0;
  private transition = { t: 0, fromPos: new THREE.Vector3(), fromLook: new THREE.Vector3() };

  private player?: Player;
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
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, COARSE ? 1.5 : 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    stage.append(this.renderer.domElement);
    // Sharper facade textures at grazing angles (less window shimmer).
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    for (const m of Object.values(this.materials)) {
      const map = (m as THREE.MeshStandardMaterial).map;
      if (map) map.anisotropy = aniso;
    }

    this.labels.setSize(innerWidth, innerHeight);
    this.labels.domElement.className = 'labels';
    stage.append(this.labels.domElement);

    this.scene.fog = new THREE.Fog(COLORS.fog, 70, 420);
    this.scene.add(createSky());
    addReflections(this.materials, this.renderer, createSky());
    this.follow = new FollowCamera(this.camera);
    this.input = new Input(stage);
    this.input.onClick = (ndc) => this.handleClick(ndc);
    this.input.onKey = (code) => this.handleKey(code);
    this.ui.onMetClick(() => this.openDirectory());
    this.ui.onPromptClick(() => this.nearest && !this.ui.cardOpen && this.meet(this.nearest));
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
    reserved.push({ x: 11.4, z: -30, facing: 0 }, { x: SPAWN.x, z: SPAWN.z, facing: 0 });
    const city = new CityGenerator(SEED, this.materials, reserved);
    this.scene.add(city.group);
    // Fetch the people models while the city is being generated.
    let peopleProgress = 0;
    const peopleReady = this.humans.preload(
      [PLAYER_LOOK.model, ...PEOPLE.map((p) => p.look.model), ...Pedestrians.models],
      (f) => (peopleProgress = f),
    );
    peopleReady.catch(() => {}); // surfaced when awaited below

    const stages: Array<[string, () => void | Promise<void>]> = [
      ['Brewing the filter coffee…', () => this.lights.follow(INTRO_LOOK)],
      ['Laying the roads…', () => city.roads()],
      ['Painting the houses…', () => city.blocks()],
      ['Raising the gopuram…', () => city.landmarks()],
      ['Planting coconut trees…', () => {
        city.beach();
        city.skyline();
        this.sea = new Sea();
        this.scene.add(this.sea.group);
      }],
      ['Calling the autos…', () => {
        this.traffic = new Traffic(SEED + 1, this.materials);
        const park = blockBounds(5, 4);
        this.cows = new Cows(SEED + 2, this.materials, [[150, 18], [146, -95], [park.cx, park.cz], [roadCenter(3), 40]]);
        this.scene.add(this.traffic.group, this.cows.group);
      }],
      ['Inviting the people…', async () => {
        while (peopleProgress < 1) {
          this.ui.setProgress((stages.length - 2 + peopleProgress) / stages.length, 'Inviting the people…');
          if (await Promise.race([peopleReady.then(() => true), nextFrame().then(() => false)])) break;
        }
        await peopleReady;
        const { colliders, waters } = city.result();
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
        this.pedestrians = new Pedestrians(this.humans, SEED + 3, [[3, 2]]);
        this.scene.add(this.pedestrians.group);
      }],
      ['Lighting the streets…', () => this.renderer.compile(this.scene, this.camera)],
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
    this.follow.target.copy(this.player!.position).add(new THREE.Vector3(0, 1.5, 0));
    this.follow.snap();
    this.ui.enterPlay();
    this.setMode('transition');
  }

  private frame() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.05);
    this.t += dt;

    windTime.value = this.t;
    this.sea?.update(this.t);
    this.traffic?.update(dt);
    this.cows?.update(dt);
    this.pedestrians?.update(dt, this.mode === 'play' ? this.player!.position : null, this.camera);
    for (const w of this.waters) w.position.y = 0.08 + Math.sin(this.t * 0.8) * 0.02;

    switch (this.mode) {
      case 'loading':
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
      for (const npc of this.npcs) npc.update(dt, this.player.position, this.camera);
      if (this.mode !== 'play') this.player.character.update(dt, 0);
    }

    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  private updateIntroCamera() {
    const a = -0.9 + this.t * 0.035;
    const r = 70;
    this.camera.position.set(INTRO_LOOK.x + Math.cos(a) * r, 30 + Math.sin(this.t * 0.2) * 2, INTRO_LOOK.z + Math.sin(a) * r);
    this.camera.lookAt(INTRO_LOOK);
  }

  private updateTransition(dt: number) {
    const tr = this.transition;
    tr.t = Math.min(1, tr.t + dt / 2.2);
    const e = tr.t < 0.5 ? 4 * tr.t ** 3 : 1 - (-2 * tr.t + 2) ** 3 / 2;
    const toPos = this.follow.desired(new THREE.Vector3(), this.follow.target);
    this.camera.position.lerpVectors(tr.fromPos, toPos, e);
    this.camera.lookAt(new THREE.Vector3().lerpVectors(tr.fromLook, this.follow.target, e));
    this.lights.follow(this.player!.position);
    if (tr.t >= 1) {
      this.follow.snap();
      this.setMode('play');
    }
  }

  private updatePlay(dt: number) {
    const player = this.player!;
    this.follow.applyInput(this.input.consumeDrag(), this.input.consumeZoom());
    if (!this.ui.cardOpen) player.update(dt, this.input, this.follow);
    else player.character.update(dt, 0);
    this.follow.target.copy(player.position).add(new THREE.Vector3(0, 1.5, 0));
    this.follow.update(dt);
    this.lights.follow(player.position);

    // Who's within saying-hi distance?
    let best: Npc | null = null;
    let bestD = MEET_RADIUS;
    for (const npc of this.npcs) {
      const d = npc.position.distanceTo(player.position);
      if (d < bestD) {
        best = npc;
        bestD = d;
      }
    }
    this.nearest = best;
    this.ui.showPrompt(best ? best.person.name : null);
    if (this.pendingMeet && this.pendingMeet.position.distanceTo(player.position) < 2.8) {
      this.meet(this.pendingMeet);
      this.pendingMeet = null;
      player.setWalkTarget(null);
    }
    // Walk away and the card closes.
    if (this.talkingTo && this.talkingTo.position.distanceTo(player.position) > MEET_RADIUS + 2) this.ui.closeCard();

    this.ui.setDistrict(districtLabelAt(player.position.x, player.position.z));
  }

  // ---------------------------------------------------------------------------

  private handleKey(code: string) {
    if (this.mode !== 'play') return;
    if (code === 'KeyE' && this.nearest && !this.ui.cardOpen) this.meet(this.nearest);
    else if (code === 'Escape') this.ui.closeCard();
  }

  private handleClick(ndc: THREE.Vector2) {
    if (this.mode !== 'play' || !this.player) return;
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.npcs.map((n) => n.hit), false);
    if (hits.length) {
      const npc = hits[0].object.userData.npc as Npc;
      if (npc.position.distanceTo(this.player.position) < MEET_RADIUS) this.meet(npc);
      else {
        this.pendingMeet = npc;
        this.player.setWalkTarget(npc.position);
      }
      return;
    }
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
        this.player?.character.wave();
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
    const f = npc.baseFacing;
    const x = npc.position.x + Math.sin(f) * 2.4;
    const z = npc.position.z + Math.cos(f) * 2.4;
    const heading = f + Math.PI;
    this.player.teleport(x, z, heading);
    this.follow.yaw = heading + Math.PI;
    this.follow.target.copy(this.player.position).add(new THREE.Vector3(0, 1.5, 0));
    this.follow.snap();
    this.meet(npc);
  }

  /** Read-only state for automated checks. */
  snapshot() {
    const p = this.player;
    return { mode: this.mode, x: p?.position.x ?? 0, z: p?.position.z ?? 0, speed: p?.speed ?? 0, distance: this.follow.distance, yaw: this.follow.yaw };
  }

  private metCount() {
    return PEOPLE.filter((p) => this.met.has(p.id)).length;
  }

  private resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = fovFor(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
    this.labels.setSize(innerWidth, innerHeight);
  }
}
