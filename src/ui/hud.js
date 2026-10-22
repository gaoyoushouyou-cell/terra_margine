import { PRESETS } from '../core/timer.js';
import { toKanji } from '../sim/names.js';

const LABEL = { idle: '夜明け前', focus: '昼', break: '夜' };
const ACTION = { idle: 'はじめる', focus: 'やめる', break: '夜を明かす' };

const GLYPH = {
  idle: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 13.5h14" /><path d="M5.5 13.5a4.5 4.5 0 0 1 9 0" /></svg>',
  focus: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="4.2" /><circle cx="10" cy="10" r="1.2" class="fill" /></svg>',
  break: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.8 4.2a6 6 0 1 0 3 10.4a5 5 0 0 1 -3 -10.4z" /></svg>',
};

const $ = (id) => document.getElementById(id);

export function formatAge(sec) {
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}分`;
  return `${Math.floor(m / 60)}時間${m % 60}分`;
}

const mmss = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export class Hud {
  constructor(h) {
    this.el = {
      root: document.documentElement,
      phaseGlyph: $('phase-glyph'),
      phaseLabel: $('phase-label'),
      tally: $('tally'),
      clock: $('clock'),
      primary: $('primary'),
      preset: $('preset'),
      sound: $('sound'),
      menuBtn: $('menu-btn'),
      menu: $('menu'),
      hint: $('hint'),
      year: $('st-year'),
      alert: $('st-alert'),
      age: $('st-age'),
      pop: $('st-pop'),
      towns: $('st-towns'),
      works: $('st-works'),
    };
    this.last = {};
    const e = this.el;
    e.primary.addEventListener('click', h.primary);
    e.preset.addEventListener('click', h.preset);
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

    e.tip = $('tip');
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

  update(timer, now, stats, totalFocus, soundOn) {
    const e = this.el;
    const phase = timer.phase;
    const set = (k, v, fn) => {
      if (this.last[k] === v) return;
      this.last[k] = v;
      fn(v);
    };

    const label = phase === 'break' && timer.long ? '長い夜' : LABEL[phase];
    set('phase', phase, (v) => {
      e.phaseGlyph.innerHTML = GLYPH[v];
      e.primary.textContent = ACTION[v];
      document.body.dataset.phase = v;
      e.hint.classList.toggle('off', v !== 'idle');
    });
    set('label', label, (v) => (e.phaseLabel.textContent = v));
    const clock = mmss(timer.remaining(now));
    set('clock', clock, (v) => (e.clock.textContent = v));

    set('tally', timer.count, (n) => {
      const dots = Math.max(4, Math.ceil(n / 4) * 4);
      let html = '';
      for (let i = 0; i < dots; i++) html += `<i class="${i < n ? 'on' : ''}${i % 4 === 0 && i ? ' gap' : ''}"></i>`;
      e.tally.innerHTML = html;
      e.tally.setAttribute('aria-label', `今日の区切り ${n}`);
    });

    const p = PRESETS[timer.preset];
    set('preset', `${p.focus} / ${p.short}|${phase === 'idle'}`, () => {
      e.preset.textContent = `${p.focus} / ${p.short}`;
      e.preset.setAttribute('aria-label', `集中${p.focus}分、休憩${p.short}分`);
      e.preset.setAttribute('aria-disabled', String(phase !== 'idle'));
    });
    set('sound', soundOn, (on) => (e.sound.textContent = on ? '音　あり' : '音　なし'));

    set('age', formatAge(totalFocus), (v) => (e.age.textContent = v));
    set('year', stats.year, (v) => (e.year.textContent = `${toKanji(v)}年`));
    set('alert', stats.alert || '', (v) => {
      e.alert.textContent = v;
      e.alert.hidden = !v;
    });
    set('pop', stats.pop, (v) => (e.pop.textContent = v));
    set('towns', stats.towns, (v) => (e.towns.textContent = v));
    set('works', stats.works, (v) => (e.works.textContent = v));

    const title = phase === 'idle' ? '余白の国' : `${clock} ${label} · 余白の国`;
    if (document.title !== title) document.title = title;
  }
}
