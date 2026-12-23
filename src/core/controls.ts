import * as THREE from 'three';
import type { Colliders } from '../world/colliders';

/**
 * Keyboard, mouse and touch state, decoupled from what they control.
 * One pointer dragging = look; two touch pointers = pinch to zoom (and drag to look);
 * a short tap/click = `onClick`. The on-screen joystick writes `stick`.
 */
export class Input {
  readonly keys = new Set<string>();
  /** Accumulated drag since last read, in pixels. */
  drag = { x: 0, y: 0 };
  wheel = 0;
  /** Accumulated pinch factor since last read (>1 = fingers spread = zoom in). */
  pinch = 1;
  /** Virtual joystick: x right, y forward, length 0..1. */
  readonly stick = { x: 0, y: 0 };
  onClick?: (ndc: THREE.Vector2) => void;
  onKey?: (code: string) => void;

  private pointers = new Map<number, { x: number; y: number; type: string }>();
  private moved = 0;
  /** The current gesture used two fingers at some point: never a tap. */
  private multi = false;
  private spread = 0;

  constructor(el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      this.keys.add(e.code);
      if (!e.repeat) this.onKey?.(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.pointers.clear();
    });

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.pointers.size === 0) {
        this.moved = 0;
        this.multi = false;
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      if (this.pointers.size >= 2) {
        this.multi = true;
        this.spread = this.fingerSpread();
      }
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      this.moved += Math.abs(dx) + Math.abs(dy);
      if (this.pointers.size >= 2) {
        // Two fingers: pinch zooms, moving both together looks around (half each).
        const spread = this.fingerSpread();
        if (this.spread > 0 && spread > 0) this.pinch *= spread / this.spread;
        this.spread = spread;
        this.drag.x += dx / 2;
        this.drag.y += dy / 2;
      } else {
        const touch = p.type !== 'mouse';
        this.drag.x += dx * (touch ? 1.25 : 1);
        this.drag.y += dy * (touch ? 1.25 : 1);
      }
    });
    const end = (e: PointerEvent, cancelled: boolean) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 1) this.spread = 0;
      const slop = p.type === 'mouse' ? 6 : 12;
      if (!cancelled && !this.multi && this.pointers.size === 0 && this.moved < slop) {
        const r = el.getBoundingClientRect();
        this.onClick?.(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1));
      }
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel += e.deltaY;
    }, { passive: false });
  }

  private fingerSpread() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  axis(neg: string[], pos: string[]) {
    return (pos.some((k) => this.keys.has(k)) ? 1 : 0) - (neg.some((k) => this.keys.has(k)) ? 1 : 0);
  }

  consumeDrag() {
    const d = { ...this.drag };
    this.drag.x = this.drag.y = 0;
    return d;
  }

  /** Wheel delta and pinch factor since last read, as one zoom multiplier for the camera distance. */
  consumeZoom() {
    const z = (1 + this.wheel * 0.0012) / this.pinch;
    this.wheel = 0;
    this.pinch = 1;
    return z;
  }
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

/** Third-person orbit rig: yaw/pitch/distance around a target, smoothed and kept out of buildings. */
export class FollowCamera {
  yaw = -Math.PI / 2;
  pitch = 0.2;
  distance = 5.6;
  colliders?: Colliders;
  /** Never further back than this: under a roof. */
  limit = Infinity;
  readonly target = new THREE.Vector3();
  private smoothTarget = new THREE.Vector3();
  /** Distance actually used after pulling in for obstacles. */
  private actual = 5.6;
  /** Seconds since the viewer last looked around by hand. */
  private idle = 10;
  private initialised = false;

  constructor(private camera: THREE.PerspectiveCamera) {}

  /** Horizontal unit vectors for camera-relative movement. */
  basis() {
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    return { forward, right };
  }

  applyInput(drag: { x: number; y: number }, zoom: number) {
    if (drag.x || drag.y) this.idle = 0;
    this.yaw -= drag.x * 0.0055;
    this.pitch = THREE.MathUtils.clamp(this.pitch + drag.y * 0.004, -0.05, 1.25);
    this.distance = THREE.MathUtils.clamp(this.distance * zoom, 2.4, 40);
  }

  private dir() {
    const c = Math.cos(this.pitch);
    return new THREE.Vector3(Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c);
  }

  /** Longest distance (up to `distance`) along the view ray that stays outside obstacles. */
  private clearDistance(target: THREE.Vector3) {
    const far = Math.min(this.distance, this.limit);
    if (!this.colliders) return far;
    const d = this.dir();
    const step = 0.4;
    for (let s = 1.2; s <= far; s += step) {
      if (this.colliders.occludes(target.x + d.x * s, target.y + d.y * s, target.z + d.z * s, 0.5, 3.5)) return Math.max(1.2, s - step);
    }
    return far;
  }

  /** Turns to whichever of these directions has the most room behind the target. */
  roomiest(yaws: number[]) {
    let best = -1;
    let pick = yaws[0];
    for (const y of yaws) {
      this.yaw = y;
      const d = this.clearDistance(this.target);
      if (d > best + 0.4) {
        best = d;
        pick = y;
      }
    }
    this.yaw = pick;
  }

  /** Where the camera wants to be for a target (obstacle-aware). */
  desired(out = new THREE.Vector3(), target = this.smoothTarget) {
    return out.copy(target).addScaledVector(this.dir(), this.clearDistance(target));
  }

  snap() {
    this.smoothTarget.copy(this.target);
    this.actual = this.clearDistance(this.smoothTarget);
    this.initialised = true;
  }

  /** Swings round behind something moving along `heading`, unless the viewer has just looked elsewhere. */
  trail(heading: number, rate: number, dt: number) {
    this.idle += dt;
    const back = heading + Math.PI;
    const k = 1 - Math.exp(-dt * rate * THREE.MathUtils.smoothstep(this.idle, 1.2, 2.4));
    this.yaw += Math.atan2(Math.sin(back - this.yaw), Math.cos(back - this.yaw)) * k;
  }

  /** Eases to a given view, unless the viewer is turning the camera by hand. */
  settleTo(yaw: number, pitch: number, distance: number, dt: number) {
    this.idle += dt;
    if (this.idle < 0.4) return;
    const k = 1 - Math.exp(-dt * 4);
    this.yaw += Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)) * k * (this.idle > 3 ? 1 : 0);
    this.pitch += (pitch - this.pitch) * k;
    this.distance += (distance - this.distance) * k;
  }

  update(dt: number, stiffness = 10) {
    if (!this.initialised) this.snap();
    this.smoothTarget.lerp(this.target, 1 - Math.exp(-dt * stiffness));
    const clear = this.clearDistance(this.smoothTarget);
    // Pull in quickly when something is in the way; ease back out.
    this.actual = THREE.MathUtils.damp(this.actual, clear, clear < this.actual ? 16 : 2.5, dt);
    this.camera.position.copy(this.smoothTarget).addScaledVector(this.dir(), this.actual);
    this.camera.lookAt(this.smoothTarget);
  }
}
