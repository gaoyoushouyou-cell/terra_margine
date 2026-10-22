import { SPEEDS } from '../core/settings.js';
import { toKanji } from '../sim/names.js';

const GLYPH = {
  // the sun on the horizon, at either end of the day
  horizon: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 13.5h14" /><path d="M5.5 13.5a4.5 4.5 0 0 1 9 0" /></svg>',
  sun: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="4.2" /><circle cx="10" cy="10" r="1.2" class="fill" /></svg>',
  moon: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.8 4.2a6 6 0 1 0 3 10.4a5 5 0 0 1 -3 -10.4z" /></svg>',
};
const GLYPH_FOR = { 朝: 'horizon', 昼: 'sun', 夕: 'horizon', 夜: 'moon' };

const $ = (id) => document.getElementById(id);

export class Hud {
  // h: { speed(s), pause(), sound(), menu(act) }
  constructor(h) {
    this.el = {
      root: document.documentElement,
      phaseGlyph: $('phase-glyph'),
      phaseLabel: $('phase-label'),
      cal: $('cal'),
      speeds: $('speeds'),
      sound: $('sound'),
      menuBtn: $('menu-btn'),
      menu: $('menu'),
      hint: $('hint'),
      year: $('st-year'),
      alert: $('st-alert'),
      pop: $('st-pop'),
      towns: $('st-towns'),
      works: $('st-works'),
      tip: $('tip'),
    };
    this.last = {};
    const e = this.el;

    // 止 ×1 ×3 ×10 ×30 ×100
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.dataset.speed = '0';
    stop.textContent = '止';
    stop.title = '止める（Space）';
    stop.addEventListener('click', h.pause);
    e.speeds.append(stop);
    for (const s of SPEEDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.speed = String(s);
      b.textContent = `×${s}`;
      b.setAttribute('aria-label', `${s}倍の速さ`);
      b.addEventListener('click', () => h.speed(s));
      e.speeds.append(b);
    }

    e.sound.addEventListener('click', h.sound);
    e.menuBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.toggleMenu();
    });
    e.menu.addEventListener('click', (ev) => {
      const act = ev.target.closest('button')?.dataset.act;
      if (!act) return;
      this.toggleMenu(false);
      h.menu(act);
    });
    document.addEventListener('click', () => this.toggleMenu(false));

    // the first hint fades once the person has had a moment to read it
    setTimeout(() => e.hint.classList.add('off'), 12000);
  }

  toggleMenu(open = this.el.menu.hidden) {
    this.el.menu.hidden = !open;
    this.el.menuBtn.setAttribute('aria-expanded', String(open));
  }

  // A small paper card beside the cursor, saying what is there and what it does.
  showTip(info, x, y) {
    const tip = this.el.tip;
    if (!info) {
      tip.hidden = true;
      return;
    }
    const key = info.title + info.lines.join('|');
    if (key !== this.last.tip) {
      this.last.tip = key;
      tip.replaceChildren();
      const head = document.createElement('div');
      head.className = 't-head';
      const t = document.createElement('strong');
      t.textContent = info.title;
      head.append(t);
      if (info.sub) {
        const s = document.createElement('span');
        s.textContent = info.sub;
        head.append(s);
      }
      tip.append(head);
      for (const line of info.lines) {
        const p = document.createElement('p');
        p.textContent = line;
        tip.append(p);
      }
    }
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    const left = x + 16 + r.width > window.innerWidth - 8 ? x - 16 - r.width : x + 16;
    const top = Math.min(window.innerHeight - r.height - 8, Math.max(8, y + 14));
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  layout(L) {
    const s = this.el.root.style;
    s.setProperty('--inner-l', `${L.inner.x}px`);
    s.setProperty('--inner-t', `${L.inner.y}px`);
    s.setProperty('--inner-r', `${window.innerWidth - L.inner.x - L.inner.w}px`);
    s.setProperty('--inner-b', `${L.inner.y + L.inner.h}px`);
    s.setProperty('--outer-b', `${L.outer.y + L.outer.h}px`);
  }

  // Paper-coloured DOM pieces follow the canvas night wash; ink turns to parchment as it darkens.
  setTint(t, night) {
    const key = t.map((v) => v.toFixed(3)).join();
    if (key === this.last.tint) return;
    this.last.tint = key;
    const s = this.el.root.style;
    const paper = [236, 227, 209].map((c, k) => Math.round(c * t[k]));
    s.setProperty('--sheet', `rgb(${paper.join(',')})`);
    const m = Math.max(0, Math.min(1, (night - 0.35) / 0.45));
    const k = m * m * (3 - 2 * m);
    const ink = [42, 36, 32].map((c, i) => Math.round(c + ([238, 228, 208][i] - c) * k));
    s.setProperty('--ink-rgb', ink.join(' '));
  }

  // v: { label, phase, stats, speed, paused, sound, catching (0..1 or null), lagging }
  update(v) {
    const e = this.el;
    const set = (k, val, fn) => {
      if (this.last[k] === val) return;
      this.last[k] = val;
      fn(val);
    };
    set('label', v.label, (l) => {
      e.phaseGlyph.innerHTML = GLYPH[GLYPH_FOR[l]];
      e.phaseLabel.textContent = l;
    });
    set('phase', v.phase, (p) => (document.body.dataset.phase = p));
    const year = `${toKanji(v.stats.year)}年`;
    set('cal', year, (y) => {
      e.cal.textContent = `暦${y}`;
      e.year.textContent = y;
    });
    set('speed', `${v.paused}|${v.speed}|${v.lagging}`, () => {
      for (const b of e.speeds.children) {
        const s = Number(b.dataset.speed);
        const on = v.paused ? s === 0 : s === v.speed;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        // the machine cannot keep up at this speed: say so quietly
        b.classList.toggle('lag', on && v.lagging);
      }
      document.body.classList.toggle('paused', v.paused);
    });
    set('sound', v.sound, (on) => (e.sound.textContent = on ? '音　あり' : '音　なし'));
    set('alert', v.stats.alert || '', (a) => {
      e.alert.textContent = a;
      e.alert.hidden = !a;
    });
    set('pop', v.stats.pop, (n) => (e.pop.textContent = n));
    set('towns', v.stats.towns, (n) => (e.towns.textContent = n));
    set('works', v.stats.works, (n) => (e.works.textContent = n));
    set('catching', v.catching == null ? '' : Math.floor(v.catching * 100), (pct) => {
      if (pct === '') {
        // caught up: let the note rest a moment, then fade
        if (this.wasCatching) setTimeout(() => e.hint.classList.add('off'), 1500);
        this.wasCatching = false;
        return;
      }
      this.wasCatching = true;
      e.hint.textContent = `留守の間の出来事を辿っています　${pct}%`;
      e.hint.classList.remove('off');
    });

    const title = `${v.paused ? '止 · ' : ''}暦${year} · 余白の国`;
    if (document.title !== title) document.title = title;
  }
}
