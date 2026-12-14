import * as THREE from 'three';
import type { Colliders } from '../world/colliders';

/** Keyboard state plus pointer drag/click/wheel, decoupled from what they control. */
export class Input {
  readonly keys = new Set<string>();
  /** Accumulated drag since last read, in pixels. */
  drag = { x: 0, y: 0 };
  wheel = 0;
  onClick?: (ndc: THREE.Vector2) => void;
  onKey?: (code: string) => void;

  private down: { x: number; y: number; id: number } | null = null;
  private last = { x: 0, y: 0 };
  private moved = 0;

  constructor(el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      this.keys.add(e.code);
      if (!e.repeat) this.onKey?.(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());

    el.addEventListener('pointerdown', (e) => {
      this.down = { x: e.clientX, y: e.clientY, id: e.pointerId };
      this.last = { x: e.clientX, y: e.clientY };
      this.moved = 0;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.down || e.pointerId !== this.down.id) return;
      const dx = e.clientX - this.last.x;
      const dy = e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.drag.x += dx;
      this.drag.y += dy;
    });
    el.addEventListener('pointerup', (e) => {
      if (!this.down || e.pointerId !== this.down.id) return;
      if (this.moved < 6) {
        const r = el.getBoundingClientRect();
        this.onClick?.(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1));
      }
      this.down = null;
    });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel += e.deltaY;
    }, { passive: false });
  }

  axis(neg: string[], pos: string[]) {
    return (pos.some((k) => this.keys.has(k)) ? 1 : 0) - (neg.some((k) => this.keys.has(k)) ? 1 : 0);
  }

  consumeDrag() {
    const d = { ...this.drag };
    this.drag.x = this.drag.y = 0;
    return d;
  }

  consumeWheel() {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

/** Third-person orbit rig: yaw/pitch/distance around a target, smoothed and kept out of buildings. */
export class FollowCamera {
  yaw = -Math.PI / 2;
  pitch = 0.42;
  distance = 13;
  colliders?: Colliders;
  readonly target = new THREE.Vector3();
  private smoothTarget = new THREE.Vector3();
  /** Distance actually used after pulling in for obstacles. */
  private actual = 13;
  private initialised = false;

  constructor(private camera: THREE.PerspectiveCamera) {}

  /** Horizontal unit vectors for camera-relative movement. */
  basis() {
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    return { forward, right };
  }

  applyInput(drag: { x: number; y: number }, wheel: number) {
    this.yaw -= drag.x * 0.0055;
    this.pitch = THREE.MathUtils.clamp(this.pitch + drag.y * 0.004, 0.08, 1.25);
    this.distance = THREE.MathUtils.clamp(this.distance * (1 + wheel * 0.0012), 5, 45);
  }

  private dir() {
    const c = Math.cos(this.pitch);
    return new THREE.Vector3(Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c);
  }

  /** Longest distance (up to `distance`) along the view ray that stays outside obstacles. */
  private clearDistance(target: THREE.Vector3) {
    if (!this.colliders) return this.distance;
    const d = this.dir();
    const step = 0.4;
    for (let s = 2; s <= this.distance; s += step) {
      if (this.colliders.occludes(target.x + d.x * s, target.y + d.y * s, target.z + d.z * s, 0.9, 3.5)) return Math.max(2.5, s - step);
    }
    return this.distance;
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

  update(dt: number) {
    if (!this.initialised) this.snap();
    this.smoothTarget.lerp(this.target, 1 - Math.exp(-dt * 10));
    const clear = this.clearDistance(this.smoothTarget);
    // Pull in at once when something is in the way; ease back out.
    this.actual = clear < this.actual ? clear : THREE.MathUtils.damp(this.actual, clear, 3, dt);
    this.camera.position.copy(this.smoothTarget).addScaledVector(this.dir(), this.actual);
    this.camera.lookAt(this.smoothTarget);
  }
}
