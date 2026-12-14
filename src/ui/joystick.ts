/** Push the stick this far (0..1) to break into a run. */
export const RUN_AT = 0.85;

/**
 * Floating thumb-stick for touch screens. Put a thumb down anywhere in the zone (bottom left)
 * and the stick centres under it; push a little to stroll, further to walk, to the rim to run.
 * Writes a vector into `out` (x right, y forward, length 0..1).
 */
export class Joystick {
  private base: HTMLElement;
  private knob: HTMLElement;
  private id: number | null = null;
  private origin = { x: 0, y: 0 };

  constructor(
    private zone: HTMLElement,
    private out: { x: number; y: number },
  ) {
    this.base = zone.querySelector('.stick-base') as HTMLElement;
    this.knob = zone.querySelector('.stick-knob') as HTMLElement;

    zone.addEventListener('pointerdown', (e) => {
      if (this.id !== null) return;
      e.preventDefault();
      this.id = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      const r = zone.getBoundingClientRect();
      const rad = this.radius;
      // Centre under the thumb, but keep the whole ring on screen.
      this.origin = {
        x: Math.min(Math.max(e.clientX, r.left + rad), r.right - rad),
        y: Math.min(Math.max(e.clientY, r.top + rad), r.bottom - rad),
      };
      this.base.style.left = `${this.origin.x - r.left}px`;
      this.base.style.top = `${this.origin.y - r.top}px`;
      zone.classList.add('active');
      this.move(e.clientX, e.clientY);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.id) this.move(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.id) return;
      this.id = null;
      this.release();
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    addEventListener('blur', () => {
      this.id = null;
      this.release();
    });
  }

  private get radius() {
    return this.base.offsetWidth / 2 || 60;
  }

  private move(cx: number, cy: number) {
    const rad = this.radius;
    let dx = (cx - this.origin.x) / rad;
    let dy = (cy - this.origin.y) / rad;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    // A small dead zone so a resting thumb doesn't creep.
    const mag = Math.min(1, len);
    const live = mag < 0.12 ? 0 : (mag - 0.12) / 0.88;
    const k = mag > 0 ? live / mag : 0;
    this.out.x = dx * k;
    this.out.y = -dy * k;
    this.knob.style.transform = `translate(${dx * rad}px, ${dy * rad}px)`;
    this.zone.classList.toggle('run', live >= RUN_AT);
  }

  private release() {
    this.out.x = this.out.y = 0;
    this.knob.style.transform = '';
    this.base.style.left = this.base.style.top = '';
    this.zone.classList.remove('active', 'run');
  }
}
