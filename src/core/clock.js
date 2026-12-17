// The day: daylight while the country works, then a night while it sleeps. Measured in world
// seconds, so it runs faster when the world is sped up. During the night the world's own
// time (and its calendar) stands still; people walk home and the lamps come on.

// Seconds of daylight in one day, at ×1. Night lasts a quarter as long.
export const DAY_LENGTHS = { short: 180, normal: 360, long: 720 };
const NIGHT_SHARE = 0.25;

export class DayClock {
  constructor(saved = {}) {
    this.phase = saved.phase ?? 'day';
    this.elapsed = saved.elapsed ?? 0;
    this.day = saved.day ?? 1;
  }

  remaining(dayLen) {
    const length = this.phase === 'night' ? dayLen * NIGHT_SHARE : dayLen;
    // A shorter day may have been selected while the clock was running.
    return Math.max(1e-7, length - this.elapsed);
  }

  // Move the day forward by `sec` world seconds. Returns how much of that was daylight
  // (for the world to simulate) and any dawns or dusks crossed on the way.
  advance(sec, { dayLen, cycle }) {
    const events = [];
    let daylight = 0;
    let left = sec;
    if (!cycle) {
      // always day: the sun never sets
      if (this.phase === 'night') {
        this.phase = 'day';
        this.elapsed = 0;
        events.push('dawn');
      }
      this.elapsed = Math.min(this.elapsed, dayLen * 0.5);
      return { daylight: sec, events };
    }
    while (left > 1e-9) {
      if (this.phase === 'day') {
        const take = Math.min(left, Math.max(0, dayLen - this.elapsed));
        daylight += take;
        this.elapsed += take;
        left -= take;
        if (this.elapsed >= dayLen - 1e-9) {
          this.phase = 'night';
          this.elapsed = 0;
          events.push('dusk');
        }
      } else {
        const nightLen = dayLen * NIGHT_SHARE;
        const take = Math.min(left, Math.max(0, nightLen - this.elapsed));
        this.elapsed += take;
        left -= take;
        if (this.elapsed >= nightLen - 1e-9) {
          this.phase = 'day';
          this.elapsed = 0;
          this.day++;
          events.push('dawn');
        }
      }
    }
    return { daylight, events };
  }

  // How dark it should be, 0..1: dusk gathers over the end of the day and lifts at dawn.
  darkness(dayLen) {
    if (this.phase === 'night') return 1;
    const f = this.elapsed / dayLen;
    if (f > 0.88) return ((f - 0.88) / 0.12) * 0.5;
    if (f < 0.06) return ((0.06 - f) / 0.06) * 0.5;
    return 0;
  }

  label(dayLen) {
    if (this.phase === 'night') return '夜';
    const f = this.elapsed / dayLen;
    if (f < 0.15) return '朝';
    if (f > 0.8) return '夕';
    return '昼';
  }

  toJSON() {
    return { phase: this.phase, elapsed: this.elapsed, day: this.day };
  }
}
