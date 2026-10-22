// Pomodoro clock, driven by wall time so it survives hidden tabs and reloads.
// Phases: idle (before dawn) -> focus (day) -> break (night) -> idle.
export const PRESETS = [
  { focus: 25, short: 5, long: 15 },
  { focus: 50, short: 10, long: 20 },
  { focus: 15, short: 3, long: 10 },
];

const today = () => new Date().toLocaleDateString('sv');

export class Pomodoro {
  constructor(saved = {}, scale = 1) {
    this.scale = scale; // dev: shrink minutes for testing
    this.preset = saved.preset ?? 0;
    this.phase = saved.phase ?? 'idle';
    this.start = saved.start ?? 0;
    this.dur = saved.dur ?? 0;
    this.long = saved.long ?? false;
    this.count = saved.count ?? 0;
    this.day = saved.day ?? today();
    this.accounted = saved.accounted ?? this.start;
  }

  get p() {
    return PRESETS[this.preset];
  }

  minutes(m) {
    return m * 60000 * this.scale;
  }

  begin(now) {
    this.phase = 'focus';
    this.start = now;
    this.dur = this.minutes(this.p.focus);
    this.accounted = now;
  }

  stop() {
    this.phase = 'idle';
  }

  cyclePreset() {
    if (this.phase === 'idle') this.preset = (this.preset + 1) % PRESETS.length;
  }

  // Seconds of focus elapsed since the last call, never past the end of the focus phase.
  consumeFocus(now) {
    if (this.phase !== 'focus') return 0;
    const end = Math.min(now, this.start + this.dur);
    const s = Math.max(0, (end - this.accounted) / 1000);
    this.accounted = end;
    return s;
  }

  update(now) {
    const events = [];
    if (this.day !== today()) {
      this.day = today();
      this.count = 0;
    }
    while (this.phase !== 'idle' && now >= this.start + this.dur) {
      const end = this.start + this.dur;
      if (this.phase === 'focus') {
        this.count++;
        this.long = this.count % 4 === 0;
        this.phase = 'break';
        this.start = end;
        this.dur = this.minutes(this.long ? this.p.long : this.p.short);
        events.push({ type: 'dusk' });
      } else {
        this.phase = 'idle';
        events.push({ type: 'wake' });
      }
    }
    return events;
  }

  remaining(now) {
    if (this.phase === 'idle') return this.minutes(this.p.focus);
    return Math.max(0, this.start + this.dur - now);
  }

  // milliseconds until focus ends, and until the following break ends
  upcoming(now) {
    if (this.phase === 'focus') {
      const toDusk = this.start + this.dur - now;
      const long = (this.count + 1) % 4 === 0;
      return { toDusk, toWake: toDusk + this.minutes(long ? this.p.long : this.p.short) };
    }
    if (this.phase === 'break') return { toDusk: null, toWake: this.start + this.dur - now };
    return { toDusk: null, toWake: null };
  }

  toJSON() {
    const { preset, phase, start, dur, long, count, day, accounted } = this;
    return { preset, phase, start, dur, long, count, day, accounted };
  }
}
