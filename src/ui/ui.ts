import { distance } from './map';
import type { Weather } from '../core/daylight';
import type { Outfit } from '../data/outfits';
import type { Kind } from '../entities/vehicles';
import type { Person } from '../data/people';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

/** Only let through links that are safe to put in an href. */
function safeHref(url: string | undefined) {
  if (!url) return null;
  if (url === '#') return url;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/** All DOM chrome: hero + loader, HUD, profile card, directory. No 3D in here. */
export class UI {
  private hero = $('#hero');
  private loader = $('#loader');
  private hud = $('#hud');
  private card = $('#card');
  private directory = $('#directory');
  private prompt = $('#prompt');
  private toastTimer = 0;
  private help = $('#help');

  constructor() {
    $('#about-btn').addEventListener('click', () => ($('#about') as HTMLDialogElement).showModal());
    $('.close', this.card).addEventListener('click', () => this.closeCard());
    $('.close', this.directory).addEventListener('click', () => (this.directory.hidden = true));
    $('#help-btn').addEventListener('click', () => (this.help.hidden = !this.help.hidden));
    for (const q of ['.close', '#help-ok']) $(q, this.help).addEventListener('click', () => (this.help.hidden = true));
  }

  setProgress(fraction: number, text: string) {
    const pct = Math.round(fraction * 100);
    $('.loader-fill', this.loader).style.width = `${pct}%`;
    $('.loader-text', this.loader).textContent = text;
    $('.loader-pct', this.loader).textContent = `${pct}%`;
    this.loader.setAttribute('aria-valuenow', String(pct));
  }

  showError(text: string) {
    this.loader.hidden = false;
    this.loader.classList.add('error');
    $('.loader-text', this.loader).textContent = text;
    $('.loader-pct', this.loader).textContent = '';
  }

  /** Software rendering detected: explain, and let them in anyway. */
  showGpuWarning(): Promise<void> {
    const box = $('#gpu-warning');
    box.hidden = false;
    this.loader.hidden = true;
    return new Promise((resolve) =>
      $('#enter-anyway').addEventListener('click', () => {
        box.hidden = true;
        this.loader.hidden = false;
        resolve();
      }, { once: true }),
    );
  }

  waitForEnter(): Promise<void> {
    this.loader.hidden = true;
    const btn = $('#enter');
    btn.hidden = false;
    btn.focus();
    return new Promise((resolve) => btn.addEventListener('click', () => resolve(), { once: true }));
  }

  enterPlay() {
    this.hero.classList.add('gone');
    setTimeout(() => (this.hero.hidden = true), 700);
    this.hud.hidden = false;
    // First visit: show the controls once.
    if (!localStorage.getItem('poc.helped')) {
      localStorage.setItem('poc.helped', '1');
      this.help.hidden = false;
    }
  }

  get helpOpen() {
    return !this.help.hidden;
  }

  closeHelp() {
    this.help.hidden = true;
  }

  setWhere(district: string, street: string | null) {
    const put = (el: HTMLElement, t: string) => el.textContent !== t && (el.textContent = t);
    put($('#district'), district);
    put($('#street'), street ?? '');
  }

  /** Distance to the destination, or null without one. */
  setGuide(metres: number | null) {
    const el = $('#guide');
    el.hidden = metres === null;
    if (metres !== null) {
      const t = distance(metres);
      const span = $('span', el);
      if (span.textContent !== t) span.textContent = t;
    }
  }

  /** Dims the screen with a line of text while travelling; null lifts it. */
  veil(text: string | null) {
    const el = $('#veil');
    if (text) $('span', el).textContent = text;
    el.classList.toggle('on', !!text);
  }

  /** An announcement: what the loudspeaker says, first line in Tamil. */
  caption(text: string | null) {
    const el = $('#caption');
    el.classList.toggle('on', !!text);
    if (text) el.querySelector('p')!.replaceChildren(...text.split('\n').map((t, i, all) => Object.assign(document.createElement('span'), { textContent: t, className: i === 0 && all.length > 1 ? 'ta' : '' })));
  }

  onGreet(fn: () => void) {
    $('#greet').addEventListener('click', fn);
  }

  private greeting?: boolean;
  setGreet(on: boolean) {
    if (this.greeting === on) return;
    this.greeting = on;
    $('#greet').hidden = !on;
  }

  toast(text: string) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('on'), 2600);
  }

  onSound(fn: () => boolean, muted: boolean) {
    const b = $('#sound-btn');
    b.classList.toggle('off', muted);
    b.addEventListener('click', () => b.classList.toggle('off', fn()));
  }

  setMet(count: number, total: number) {
    $('#met span').innerHTML = `Met <b>${count}</b> / ${total}`;
  }

  onMetClick(fn: () => void) {
    $('#met').addEventListener('click', fn);
  }

  /** The "Say vanakkam" prompt doubles as a button (the touch equivalent of E). */
  onPromptClick(fn: () => void) {
    this.prompt.addEventListener('click', fn);
  }

  showPrompt(name: string | null) {
    this.prompt.hidden = !name || !this.card.hidden;
    if (name) $('b', this.prompt).textContent = name;
  }

  onRide(fn: () => void) {
    $('#ride').addEventListener('click', fn);
  }

  onView(fn: () => void) {
    $('#view').addEventListener('click', fn);
  }

  /** The style picker: a row of looks. `onOpen` lets the camera come round to the front. */
  outfits(list: Outfit[], current: string, onPick: (o: Outfit) => void, onOpen: (open: boolean) => void) {
    const panel = $('#style');
    const row = $('ul', panel);
    const mark = (id: string) => row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === id)));
    row.append(...list.map((o) => {
      const li = document.createElement('li');
      const b = Object.assign(document.createElement('button'), { type: 'button' });
      b.dataset.id = o.id;
      const dot = document.createElement('i');
      dot.style.background = `linear-gradient(135deg, ${o.swatch[0]} 0 55%, ${o.swatch[1]} 55%)`;
      b.append(dot, Object.assign(document.createElement('span'), { textContent: o.name }));
      b.addEventListener('click', () => {
        mark(o.id);
        onPick(o);
      });
      li.append(b);
      return li;
    }));
    mark(current);
    const show = (open: boolean) => {
      panel.hidden = !open;
      onOpen(open);
    };
    $('#style-btn').addEventListener('click', () => show(panel.hidden === true));
    $('.close', panel).addEventListener('click', () => show(false));
  }

  /** Which vehicle is one's own. */
  garage(list: Partial<Record<Kind, { name: string; note: string }>>, current: Kind, onPick: (k: Kind) => void) {
    const row = $('#garage');
    for (const [kind, v] of Object.entries(list) as Array<[Kind, { name: string; note: string }]>) {
      const b = Object.assign(document.createElement('button'), { type: 'button' });
      b.dataset.kind = kind;
      b.setAttribute('aria-pressed', String(kind === current));
      b.append(Object.assign(document.createElement('strong'), { textContent: v.name }), Object.assign(document.createElement('small'), { textContent: v.note }));
      b.addEventListener('click', () => {
        row.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
        onPick(kind);
      });
      row.append(b);
    }
  }

  onHorn(fn: () => void) {
    $('#horn').addEventListener('click', fn);
  }

  private ride = '';
  /** What the main button does now, if anything; `how` one is getting about decides the other buttons. */
  setRide(state: 'away' | 'near' | 'riding', label = '', how: 'drive' | 'aboard' | 'sky' = 'drive') {
    const key = `${state}:${label}:${how}`;
    if (this.ride === key) return;
    this.ride = key;
    document.body.dataset.ride = state;
    const b = $('#ride');
    b.hidden = state === 'away';
    $('span', b).textContent = label;
    $('#view').hidden = $('#speed').hidden = state !== 'riding' || how === 'sky';
    $('#horn').hidden = state !== 'riding' || how !== 'drive';
    if (state !== 'riding') this.setAboard(null);
  }

  /** The next stop or station, while someone else drives. */
  setAboard(text: string | null) {
    const el = $('#next');
    el.hidden = !text;
    if (text && el.textContent !== text) el.textContent = text;
  }

  onOffer(fn: () => void) {
    $('#offer').addEventListener('click', fn);
  }

  /** The lift button: its label, or null when there is nobody to ask. */
  setOffer(text: string | null) {
    const b = $('#offer');
    b.hidden = !text;
    const s = $('span', b);
    if (text && s.textContent !== text) s.textContent = text;
  }

  /** Time of day and weather. */
  dayPanel(hour: number, weather: Weather, onHour: (h: number) => void, onWeather: (w: Weather | 'live') => void) {
    const slider = $('#hour') as HTMLInputElement;
    const chips = [...document.querySelectorAll<HTMLButtonElement>('#day [data-sky]')];
    const mark = (w: string) => chips.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.sky === w)));
    slider.addEventListener('input', () => {
      this.setHour(Number(slider.value));
      onHour(Number(slider.value));
      if (chips.find((c) => c.getAttribute('aria-pressed') === 'true')?.dataset.sky === 'live') mark('');
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('#day [data-hour]')) b.addEventListener('click', () => {
      this.setHour(Number(b.dataset.hour));
      onHour(Number(b.dataset.hour));
    });
    for (const c of chips) c.addEventListener('click', () => {
      mark(c.dataset.sky!);
      onWeather(c.dataset.sky as Weather | 'live');
    });
    this.setHour(hour);
    mark(weather);
    $('#day-btn').addEventListener('click', () => this.toggleDay());
    $('#day .close').addEventListener('click', () => this.toggleDay());
  }

  toggleDay() {
    const p = $('#day');
    p.hidden = !p.hidden;
  }

  setHour(h: number) {
    ($('#hour') as HTMLInputElement).value = String(h);
    const m = Math.round((h % 24) * 60);
    const H = Math.floor(m / 60) % 24;
    $('#day output').textContent = `${H % 12 || 12}:${String(m % 60).padStart(2, '0')} ${H < 12 ? 'am' : 'pm'}`;
  }

  onSky(fn: () => void) {
    $('#sky-btn').addEventListener('click', fn);
  }

  private keysFor = '';
  /** The keyboard panel: what the keys do right now, lit while held. */
  setKeys(mode: 'walk' | 'ride' | 'drive' | 'aboard' | 'sky', down: Set<string>) {
    const el = $('#keys');
    if (this.keysFor !== mode) {
      this.keysFor = mode;
      const words: Record<typeof mode, [string, string, string, string, Array<[string, string]>]> = {
        walk: ['Walk', 'Back', 'Left', 'Right', [['ShiftLeft', 'Shift · run'], ['KeyF', 'F · get on'], ['KeyG', 'G · wave'], ['KeyC', 'C · sky view']]],
        ride: ['Go', 'Brake', 'Left', 'Right', [['Space', 'Space · handbrake'], ['KeyV', 'V · rider’s view'], ['KeyR', 'R · offer a ride'], ['KeyH', 'H · horn']]],
        drive: ['Go', 'Brake', 'Left', 'Right', [['Space', 'Space · handbrake'], ['KeyV', 'V · driver’s view'], ['KeyH', 'H · horn']]],
        aboard: ['', '', '', '', [['KeyF', 'F · get off'], ['KeyV', 'V · front seat']]],
        sky: ['Forward', 'Back', 'Left', 'Right', [['ShiftLeft', 'Shift · faster'], ['KeyF', 'F · land here'], ['KeyC', 'C · go back']]],
      };
      const [w, s, a, d, more] = words[mode];
      const cap = (code: string, alt: string, letter: string, arrow: string, word: string) => (word ? `<div class="cap" data-code="${code} ${alt}"><b>${letter}</b><i>${arrow}</i><span>${word}</span></div>` : '');
      $('.pads', el).innerHTML = `${cap('KeyW', 'ArrowUp', 'W', '↑', w)}<div>${cap('KeyA', 'ArrowLeft', 'A', '←', a)}${cap('KeyS', 'ArrowDown', 'S', '↓', s)}${cap('KeyD', 'ArrowRight', 'D', '→', d)}</div>`;
      $('.more', el).innerHTML = more.map(([c, t]) => `<div class="cap wide" data-code="${c}"><span>${t}</span></div>`).join('');
    }
    for (const c of el.querySelectorAll<HTMLElement>('.cap')) c.classList.toggle('down', c.dataset.code!.split(' ').some((k) => down.has(k)));
  }

  setSpeed(kmh: number, top: number) {
    const el = $('#speed b');
    const t = String(Math.round(kmh));
    if (el.textContent !== t) el.textContent = t;
    $('#speed .fill').style.strokeDasharray = `${Math.min(100, (kmh / top) * 100).toFixed(1)} 100`;
  }

  get cardOpen() {
    return !this.card.hidden;
  }

  private onClose?: () => void;

  openCard(p: Person, area: string, met: boolean, onSayHi: () => void, onClose: () => void) {
    this.directory.hidden = true;
    this.onClose?.();
    this.onClose = onClose;
    const c = this.card;
    const badges = $('.card-badges', c);
    badges.replaceChildren();
    if (p.openToWork) badges.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: 'Open to work' }));
    if (p.sample) badges.append(Object.assign(document.createElement('span'), { className: 'badge sample', textContent: 'Sample profile' }));
    $('.card-name', c).textContent = p.name;
    $('.card-role', c).textContent = p.company ? `${p.role} · ${p.company}` : p.role;
    $('.card-where', c).textContent = `📍 ${area}`;
    $('.card-prev', c).textContent = p.previously ? `Previously: ${p.previously}` : '';
    $('.card-note', c).textContent = p.note ? `${p.note.emoji} ${p.note.text}` : '';
    const skills = $('.card-skills', c);
    skills.replaceChildren(...p.skills.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
    const links = $('.card-links', c);
    links.replaceChildren();
    for (const [key, label] of [['portfolio', 'Portfolio'], ['linkedin', 'LinkedIn'], ['x', 'X']] as const) {
      const href = safeHref(p.links[key]);
      if (!href) continue;
      const a = Object.assign(document.createElement('a'), { href, textContent: `${label} ↗`, target: '_blank', rel: 'noopener noreferrer' });
      links.append(a);
    }
    const hi = $('#say-hi', c) as HTMLButtonElement;
    hi.textContent = met ? 'Vanakkam again 👋' : 'Say vanakkam 👋';
    hi.onclick = () => {
      onSayHi();
      hi.textContent = 'Vanakkam! 🙏';
    };
    c.hidden = false;
    this.prompt.hidden = true;
  }

  closeCard() {
    if (this.card.hidden) return;
    this.card.hidden = true;
    const cb = this.onClose;
    this.onClose = undefined;
    cb?.();
  }

  toggleDirectory(people: Array<{ person: Person; area: string; met: boolean }>, onGo: (p: Person) => void) {
    if (!this.directory.hidden) {
      this.directory.hidden = true;
      return;
    }
    this.closeCard();
    const ul = $('ul', this.directory);
    ul.replaceChildren(
      ...people.map(({ person, area, met }) => {
        const li = document.createElement('li');
        const who = document.createElement('div');
        who.className = 'who';
        const b = document.createElement('b');
        b.textContent = `${person.name}${met ? ' ✓' : ''}`;
        const s = document.createElement('span');
        s.textContent = `${person.role} · ${area}${person.openToWork ? ' · open to work' : ''}`;
        who.append(b, s);
        const go = Object.assign(document.createElement('button'), { type: 'button', className: 'btn go', textContent: 'Go ▸' });
        go.addEventListener('click', () => {
          this.directory.hidden = true;
          onGo(person);
        });
        li.append(who, go);
        return li;
      }),
    );
    this.directory.hidden = false;
  }
}
