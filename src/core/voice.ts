import type { Sound } from './sound';

export interface Notice {
  /** Two notes, three notes, or none before it. */
  chime: 'metro' | 'rail' | 'air' | null;
  ta?: string;
  en: string;
  /** Said before: not again for this many seconds. */
  key?: string;
  every?: number;
}

/**
 * Public announcements: a chime, then Tamil and English, spoken by the voices the device has, with the words on screen for everyone
 * (and for those who keep the sound off). The wording is ours, in the manner of the real thing.
 */
export class Voice {
  private queue: Notice[] = [];
  private busy = false;
  private until = 0;
  private said = new Map<string, number>();
  private voices: SpeechSynthesisVoice[] = [];
  /** For checks. */
  last = '';
  count = 0;

  constructor(private sound: Sound, private show: (text: string | null) => void) {
    const s = window.speechSynthesis;
    if (!s) return;
    const load = () => (this.voices = s.getVoices());
    load();
    s.addEventListener?.('voiceschanged', load);
  }

  private pick(lang: string) {
    const l = this.voices.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang));
    // One that lives on the device, if there is one: nothing leaves it.
    return l.find((v) => v.localService) ?? l[0];
  }

  say(n: Notice) {
    const now = performance.now() / 1000;
    if (n.key) {
      if (now - (this.said.get(n.key) ?? -1e9) < (n.every ?? 60)) return;
      this.said.set(n.key, now);
    }
    if (this.queue.length > 1) return;
    this.queue.push(n);
    this.next();
  }

  /** Leaves off at once: one has walked away. */
  hush() {
    this.queue = [];
    if (!this.busy) return;
    this.busy = false;
    this.until = 0;
    window.speechSynthesis?.cancel();
    this.show(null);
  }

  private next() {
    if (this.busy) return;
    const n = this.queue.shift();
    if (!n) return;
    this.busy = true;
    this.last = n.en;
    this.count++;
    const ta = this.pick('ta');
    const en = this.pick('en-in') ?? this.pick('en-gb') ?? this.pick('en');
    const parts: Array<[string, SpeechSynthesisVoice | undefined]> = [];
    if (n.ta && ta) parts.push([n.ta, ta]);
    parts.push([n.en, en]);
    this.show(n.ta ? `${n.ta}\n${n.en}` : n.en);
    // However the voices behave, the words stay up long enough to read and then make way.
    const read = 1.4 + (n.en.length + (parts.length > 1 ? n.ta!.length : 0)) * 0.075;
    this.until = performance.now() / 1000 + Math.min(16, Math.max(4, read));
    if (n.chime) this.sound.chime(n.chime);
    if (!this.sound.muted && window.speechSynthesis && en) {
      setTimeout(() => {
        if (!this.busy) return;
        for (const [text, voice] of parts) {
          const u = new SpeechSynthesisUtterance(text);
          u.voice = voice ?? null;
          u.lang = voice?.lang ?? 'en-IN';
          u.rate = 0.92;
          u.volume = 0.75;
          window.speechSynthesis.speak(u);
        }
      }, n.chime ? 1300 : 50);
    }
  }

  update() {
    if (!this.busy || performance.now() / 1000 < this.until) return;
    this.busy = false;
    this.show(null);
    this.next();
  }
}

/** What is said where. Names of places go in as the map spells them. */
export const SAY = {
  metroNext: (to: string, name: string): Notice => ({ chime: 'metro', key: `mn${name}${to}`, every: 55, ta: `${to} செல்லும் ரயில் விரைவில் வருகிறது. மஞ்சள் கோட்டிற்குப் பின்னால் நிற்கவும்.`, en: `The train towards ${to} is arriving. Please stand behind the yellow line.` }),
  metroHere: (to: string, name: string): Notice => ({ chime: null, key: `mh${name}${to}`, every: 40, ta: `இந்த ரயில் ${to} செல்கிறது.`, en: `This train goes to ${to}. Please let passengers get off first.` }),
  aboardNext: (stop: string): Notice => ({ chime: 'metro', key: `an${stop}`, every: 45, ta: `அடுத்த நிலையம், ${stop}.`, en: `Next station: ${stop}. Doors open on the left.` }),
  aboardHere: (stop: string): Notice => ({ chime: null, key: `ah${stop}`, every: 45, ta: `${stop}.`, en: `${stop}. Please mind the gap.` }),
  railNext: (to: string, platform: number, minutes: number, name: string): Notice => ({
    chime: 'rail', key: `rn${name}${to}`, every: 60, ta: `பயணிகளின் கனிவான கவனத்திற்கு. ${to} செல்லும் மின்சார ரயில் ${platform}-ஆம் நடைமேடைக்கு வந்து கொண்டிருக்கிறது.`,
    en: `Your attention please. The local train to ${to} ${minutes > 0 ? `will reach platform ${platform} in ${minutes} minute${minutes > 1 ? 's' : ''}` : `is arriving on platform ${platform}`}.`,
  }),
  railSafe: (name: string): Notice => ({ chime: 'rail', key: `rs${name}`, every: 150, ta: 'தண்டவாளத்தைக் கடக்காதீர்கள். நடை மேம்பாலத்தைப் பயன்படுத்தவும்.', en: 'Please do not cross the tracks. Use the footbridge.' }),
  busNext: (stop: string): Notice => ({ chime: null, key: `bn${stop}`, every: 40, ta: `அடுத்த நிறுத்தம், ${stop}.`, en: `Next stop: ${stop}.` }),
  boarding: (airline: string, city: string, gate: string): Notice => ({ chime: 'air', key: `fb${city}`, every: 120, ta: `${city} செல்லும் ${airline} விமானத்திற்கான பயணிகள் ${gate}-ஆம் வாயிலுக்கு வரவும்.`, en: `${airline} passengers to ${city}: your flight is now boarding at gate ${gate}.` }),
  lastCall: (airline: string, city: string, gate: string): Notice => ({ chime: 'air', key: `fl${city}`, every: 120, ta: `${city} செல்லும் விமானத்திற்கான இறுதி அழைப்பு.`, en: `This is the last call for the ${airline} flight to ${city}. Please go to gate ${gate} at once.` }),
  landed: (airline: string, city: string, belt: number): Notice => ({ chime: 'air', key: `fa${city}`, every: 120, ta: `${city}-இல் இருந்து வந்த விமானம் தரையிறங்கியது.`, en: `The ${airline} flight from ${city} has landed. Bags will be on belt ${belt}.` }),
  bags: (): Notice => ({ chime: 'air', key: 'bags', every: 170, ta: 'உங்கள் உடைமைகளை கவனமாகப் பார்த்துக்கொள்ளவும்.', en: 'Please keep your bags with you at all times.' }),
  cabin: (text: string, ta?: string): Notice => ({ chime: 'metro', ta, en: text }),
};
