// poster.js: turns frames into a poster (an SVG string).
// No DOM here, so node can test it.
//
// A frame is { p, a, g, o }:
//   p  pitch as a MIDI note number (0 = no pitch)
//   a  loudness 0..1
//   g  what the AI heard, an index into GROUPS
//   o  true when a new sound starts

import { GROUPS } from './groups.js?v=15';
import { KOALA } from './koala.js?v=15';

export const FPS = 20;
export const MAX_SECONDS = 40;
export const INK = '#2b1a12';
// the bakery-box palette: cocoa, caramel, butter, sky, peach
export const COLORS = {
  blue: '#3b2318', // cocoa
  red: '#b5681f', // caramel
  yellow: '#f3d58b', // butter
  lettuce: '#a8d2ee', // sky
  beans: '#4f7fae', // denim
  orange: '#de9a45', // honey
  cream: '#fbf0dc', // milk
  pink: '#f4c4a1', // peach
};

const PW = 900;
const PH = 1200;
const ART_TOP = 290;
const ART_BOTTOM = 990;
const ROW_FRAMES = 120; // six seconds per row
const LOUD = 0.06;

// background, headline colour and shape colours for each kind of sound
const SCHEME = {
  other: { bg: 'red', head: 'cream' },
  sing: { bg: 'red', head: 'yellow' },
  hum: { bg: 'beans', head: 'cream' },
  talk: { bg: 'orange', head: 'cream' },
  laugh: { bg: 'pink', head: 'red' },
  clap: { bg: 'yellow', head: 'red' },
  whistle: { bg: 'lettuce', head: 'blue' },
  breath: { bg: 'blue', head: 'pink' },
};
const SHAPE_COLOR = {
  other: ['cream', 'pink', 'yellow'],
  sing: ['yellow', 'orange', 'pink'],
  hum: ['lettuce', 'yellow', 'cream'],
  talk: ['cream', 'pink', 'lettuce', 'yellow'],
  laugh: ['pink', 'yellow', 'cream'],
  clap: ['orange', 'red', 'yellow'],
  whistle: ['cream', 'lettuce', 'pink'],
  breath: ['cream', 'pink'],
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// ---------- helpers ----------

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r1 = (v) => Math.round(v * 10) / 10;
const loud = (f) => f.a > LOUD;

function median(list) {
  const s = [...list].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

export function noteName(midi) {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

export function posterNumber(frames) {
  let h = 2166136261;
  for (const f of frames) {
    h ^= f.p * 31 + Math.round(f.a * 15) * 7 + f.g;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function colorFor(group, bg, k) {
  const list = SHAPE_COLOR[GROUPS[group].key].filter((c) => c !== bg);
  return COLORS[list[k % list.length]];
}

// ---------- reading the frames ----------

// What the AI heard, as shares of all the loud frames.
export function summary(frames) {
  const counts = new Array(GROUPS.length).fill(0);
  let total = 0;
  const pitches = [];
  for (const f of frames) {
    if (!loud(f)) continue;
    counts[f.g]++;
    total++;
    if (f.p > 0) pitches.push(f.p);
  }
  const shares = counts
    .map((n, g) => ({ g, name: GROUPS[g].name, pct: total ? Math.round((n / total) * 100) : 0 }))
    .filter((s) => s.pct > 0)
    .sort((x, y) => y.pct - x.pct);
  const top = shares[0] ? shares[0].g : 0;
  return {
    shares,
    top,
    seconds: frames.length / FPS,
    note: pitches.length ? noteName(median(pitches)) : null,
    mid: pitches.length ? median(pitches) : 60,
  };
}

// Runs of loud frames of one kind. Short gaps (1 frame) are bridged.
export function events(frames) {
  const out = [];
  let cur = null;
  let quiet = 0;
  frames.forEach((f, i) => {
    if (loud(f) && (!cur || cur.g === f.g)) {
      if (!cur) cur = { g: f.g, start: i, frames: [], onsets: [] };
      cur.frames.push({ t: i, p: f.p, a: f.a });
      if (f.o) cur.onsets.push({ t: i, a: f.a });
      quiet = 0;
      return;
    }
    if (cur && !loud(f) && quiet < 1) {
      quiet++;
      return;
    }
    if (cur) out.push(cur);
    cur = null;
    quiet = 0;
    if (loud(f)) {
      cur = { g: f.g, start: i, frames: [{ t: i, p: f.p, a: f.a }], onsets: f.o ? [{ t: i, a: f.a }] : [] };
    }
  });
  if (cur) out.push(cur);
  for (const e of out) {
    e.len = e.frames[e.frames.length - 1].t - e.start + 1;
    e.amp = Math.max(...e.frames.map((f) => f.a));
  }
  return out;
}

// ---------- the time path ----------
// Time runs along a snake: left to right, drop, right to left, and so on.

function makePath(totalFrames) {
  const rows = clamp(Math.ceil(totalFrames / ROW_FRAMES), 2, 5);
  const rowH = (ART_BOTTOM - ART_TOP) / rows;
  const x0 = 110;
  const x1 = PW - 110;
  const perRow = Math.max(ROW_FRAMES, Math.ceil(totalFrames / rows));
  const at = (t) => {
    const row = clamp(Math.floor(t / perRow), 0, rows - 1);
    const u = clamp((t - row * perRow) / perRow, 0, 1);
    const x = row % 2 === 0 ? x0 + u * (x1 - x0) : x1 - u * (x1 - x0);
    return { x, y: ART_TOP + rowH * (row + 0.5), row };
  };
  let d = '';
  for (let r = 0; r < rows; r++) {
    const y = ART_TOP + rowH * (r + 0.5);
    const [a, b] = r % 2 === 0 ? [x0, x1] : [x1, x0];
    d += r === 0 ? `M${a},${r1(y)}` : '';
    d += `L${b},${r1(y)}`;
    if (r < rows - 1) {
      const side = r % 2 === 0 ? x1 + rowH / 2 : x0 - rowH / 2;
      d += `Q${r1(side)},${r1(y + rowH / 2)} ${b},${r1(y + rowH)}`;
    }
  }
  return { at, rows, rowH, d };
}

// ---------- shapes ----------

function smooth(points) {
  if (points.length < 3) return `M${points.map((p) => `${r1(p[0])},${r1(p[1])}`).join('L')}`;
  let d = `M${r1(points[0][0])},${r1(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${r1(x)},${r1(y)} ${r1((x + nx) / 2)},${r1((y + ny) / 2)}`;
  }
  const last = points[points.length - 1];
  return `${d}L${r1(last[0])},${r1(last[1])}`;
}

function outlinedStroke(d, width, color, outline = 8) {
  return `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${r1(width + outline)}" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="${d}" fill="none" stroke="${color}" stroke-width="${r1(width)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

// splits an event into pieces that stay on one row
function piecesByRow(e, path) {
  const pieces = [];
  let cur = null;
  for (const f of e.frames) {
    const row = path.at(f.t).row;
    if (!cur || cur.row !== row) {
      cur = { row, frames: [] };
      pieces.push(cur);
    }
    cur.frames.push(f);
  }
  return pieces;
}

function lift(p, mid, rowH) {
  return p > 0 ? clamp(-(p - mid) * 5, -rowH * 0.36, rowH * 0.36) : 0;
}

const SHAPES = {
  // a thick ribbon that follows the melody
  sing(e, ctx) {
    let out = '';
    for (const piece of piecesByRow(e, ctx.path)) {
      let lastY = 0;
      const raw = piece.frames.map((f) => {
        const { x, y } = ctx.path.at(f.t);
        if (f.p > 0) lastY = lift(f.p, ctx.mid, ctx.path.rowH);
        return [x, y + lastY];
      });
      // a short moving average so whole-semitone steps read as a curve
      const pts = raw.map(([x], i) => {
        const win = raw.slice(Math.max(0, i - 2), i + 3);
        return [x, win.reduce((sum, q) => sum + q[1], 0) / win.length];
      });
      if (pts.length === 1) pts.push([pts[0][0] + 4, pts[0][1]]);
      out += outlinedStroke(smooth(pts), (12 + e.amp * 16) * ctx.s, ctx.color(0));
      const [ex, ey] = pts[pts.length - 1];
      out += `<circle cx="${r1(ex)}" cy="${r1(ey)}" r="${r1((9 + e.amp * 8) * ctx.s)}" fill="${ctx.color(1)}" stroke="${INK}" stroke-width="5"/>`;
    }
    return out;
  },

  // loops that curl along the line
  whistle(e, ctx) {
    let out = '';
    for (const piece of piecesByRow(e, ctx.path)) {
      const pts = [];
      piece.frames.forEach((f, k) => {
        const { x, y } = ctx.path.at(f.t);
        const ly = lift(f.p, ctx.mid, ctx.path.rowH);
        const a = k * 0.9;
        const r = (10 + f.a * 10) * ctx.s;
        pts.push([x + Math.cos(a) * r, y + ly + Math.sin(a) * r]);
      });
      if (pts.length > 1) out += outlinedStroke(smooth(pts), 6, ctx.color(0), 7);
    }
    return out;
  },

  // rings that spread out from the middle of the hum
  hum(e, ctx) {
    const mid = e.frames[Math.floor(e.frames.length / 2)];
    const { x, y } = ctx.path.at(mid.t);
    const cy = y + lift(mid.p, ctx.mid, ctx.path.rowH);
    const R = clamp((18 + e.len * 1.2) * ctx.s, 24, ctx.path.rowH * 0.48) * (0.7 + e.amp * 0.4);
    let out = '';
    const rings = 3;
    for (let k = rings; k >= 1; k--) {
      out += `<circle cx="${r1(x)}" cy="${r1(cy)}" r="${r1((R * k) / rings)}" fill="${ctx.color(k)}" stroke="${INK}" stroke-width="5"/>`;
    }
    return out + `<circle cx="${r1(x)}" cy="${r1(cy)}" r="${r1(R / 8)}" fill="${INK}"/>`;
  },

  // chunky bricks, like words on a line
  talk(e, ctx) {
    let out = '';
    let t = e.start;
    let k = 0;
    const end = e.start + e.len;
    while (t < end) {
      const span = Math.min(end - t, 4 + Math.floor(ctx.rand() * 7));
      const a = ctx.path.at(t);
      const b = ctx.path.at(t + span - 0.6);
      if (a.row === b.row) {
        const h = (22 + e.amp * 22) * ctx.s;
        const x = Math.min(a.x, b.x);
        const w = Math.max(Math.abs(b.x - a.x), h * 1.1);
        const dy = (k % 2 ? -1 : 1) * (4 + ctx.rand() * 8);
        out += `<rect x="${r1(x)}" y="${r1(a.y - h / 2 + dy)}" width="${r1(w)}" height="${r1(h)}" rx="${r1(h / 2.4)}" fill="${ctx.color(k)}" stroke="${INK}" stroke-width="5"/>`;
      }
      t += span + 1;
      k++;
    }
    return out;
  },

  // bubbles that bounce
  laugh(e, ctx) {
    let out = '';
    const n = Math.max(1, Math.ceil(e.len / 4));
    for (let k = 0; k < n; k++) {
      const t = e.start + (k + 0.5) * (e.len / n);
      const { x, y } = ctx.path.at(t);
      const r = (10 + ctx.rand() * 14) * (0.6 + e.amp * 0.6) * ctx.s;
      const by = y - Math.abs(Math.sin(k * 1.3)) * ctx.path.rowH * 0.3;
      out += `<circle cx="${r1(x)}" cy="${r1(by)}" r="${r1(r)}" fill="${ctx.color(k)}" stroke="${INK}" stroke-width="5"/>`
        + `<path d="M${r1(x - r * 0.5)},${r1(by - r * 0.1)}a${r1(r * 0.5)},${r1(r * 0.5)} 0 0 1 ${r1(r * 0.45)},${r1(-r * 0.42)}" fill="none" stroke="${COLORS.cream}" stroke-width="4" stroke-linecap="round"/>`;
    }
    return out;
  },

  // a comic burst on every clap
  clap(e, ctx) {
    const hits = e.onsets.length ? e.onsets : [{ t: e.start, a: e.amp }];
    let out = '';
    hits.forEach((h, k) => {
      const { x, y } = ctx.path.at(h.t);
      const R = (22 + h.a * 30) * ctx.s;
      const spikes = 9;
      let d = '';
      for (let i = 0; i < spikes * 2; i++) {
        const ang = (i / (spikes * 2)) * Math.PI * 2 + ctx.rand() * 0.2;
        const rr = i % 2 ? R * 0.52 : R * (0.9 + ctx.rand() * 0.25);
        d += `${i ? 'L' : 'M'}${r1(x + Math.cos(ang) * rr)},${r1(y + Math.sin(ang) * rr)}`;
      }
      out += `<path d="${d}Z" fill="${ctx.color(k)}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>`
        + `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(R * 0.22)}" fill="${COLORS.cream}" stroke="${INK}" stroke-width="4"/>`;
    });
    return out;
  },

  // a puffy cloud
  breath(e, ctx) {
    const mid = e.frames[Math.floor(e.frames.length / 2)];
    const { x, y } = ctx.path.at(mid.t);
    const w = clamp(e.len * 3.5 * ctx.s, 50, 220) * (0.7 + e.amp * 0.4);
    const puffs = [];
    const n = 5;
    for (let k = 0; k < n; k++) {
      const px = x - w / 2 + (w * (k + 0.5)) / n;
      const pr = w / n * (0.75 + ctx.rand() * 0.4) + (k === 2 ? 8 : 0);
      puffs.push([px, y + (k % 2 ? -pr * 0.35 : 0), pr]);
    }
    const col = ctx.color(0);
    return puffs.map(([px, py, pr]) => `<circle cx="${r1(px)}" cy="${r1(py)}" r="${r1(pr + 5)}" fill="${INK}"/>`).join('')
      + puffs.map(([px, py, pr]) => `<circle cx="${r1(px)}" cy="${r1(py)}" r="${r1(pr)}" fill="${col}"/>`).join('');
  },

  // little dashes for anything else
  other(e, ctx) {
    let out = '';
    const n = Math.max(1, Math.ceil(e.len / 3));
    for (let k = 0; k < n; k++) {
      const { x, y } = ctx.path.at(e.start + (k * e.len) / n);
      const a = ctx.rand() * Math.PI;
      const L = (10 + e.amp * 14) * ctx.s;
      const ox = (ctx.rand() - 0.5) * 30;
      const oy = (ctx.rand() - 0.5) * 50;
      out += `<path d="M${r1(x + ox - Math.cos(a) * L)},${r1(y + oy - Math.sin(a) * L)}L${r1(x + ox + Math.cos(a) * L)},${r1(y + oy + Math.sin(a) * L)}" stroke="${ctx.color(k)}" stroke-width="9" stroke-linecap="round"/>`;
    }
    return out;
  },
};

// ---------- doodles and text ----------

function doodles(rand, bg) {
  const pick = ['cream', 'yellow', 'pink', 'lettuce'].filter((c) => c !== bg);
  let out = '';
  for (let k = 0; k < 34; k++) {
    const x = 30 + rand() * (PW - 60);
    const y = 30 + rand() * (PH - 230); // keep the footer text clear
    const a = rand() * Math.PI;
    const L = 8 + rand() * 9;
    out += `<path d="M${r1(x)},${r1(y)}l${r1(Math.cos(a) * L)},${r1(Math.sin(a) * L)}" stroke="${COLORS[pick[k % pick.length]]}" stroke-width="7" stroke-linecap="round"/>`;
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

// Chewy advance widths (em) so the headline always fits its arc.
const HEAD_W = {"A": 0.557, "B": 0.476, "C": 0.471, "D": 0.547, "E": 0.47, "F": 0.403, "G": 0.521, "H": 0.533, "I": 0.352, "J": 0.426, "K": 0.525, "L": 0.49, "M": 0.745, "N": 0.633, "O": 0.525, "P": 0.477, "Q": 0.532, "R": 0.511, "S": 0.354, "T": 0.372, "U": 0.588, "V": 0.485, "W": 0.64, "X": 0.479, "Y": 0.435, "Z": 0.429, " ": 0.235, "!": 0.242, "?": 0.488};

function headline(title, color) {
  const ems = [...title].reduce((w, c) => w + (HEAD_W[c] ?? 0.55), 0);
  // the arc is about 797 units long; keep some spare so nothing gets cut at the ends
  const size = Math.min(180, Math.floor((750 - title.length * 2) / ems));
  return `<path id="arc" d="M70,250 Q450,40 830,250" fill="none"/>`
    + `<text font-family="Chewy, Arial Rounded MT Bold, sans-serif" font-size="${size}" fill="${color}" letter-spacing="2">`
    + `<textPath href="#arc" startOffset="50%" text-anchor="middle">${esc(title)}</textPath></text>`;
}

function footer(sum, fg, accent, number) {
  const lines = sum.shares.slice(0, 3);
  let out = `<text x="70" y="1048" font-family="Chewy, Arial Rounded MT Bold, sans-serif" font-size="30" fill="${accent}">kata AI</text>`;
  if (!lines.length) {
    out += `<text x="70" y="1090" font-family="Poppins, sans-serif" font-weight="700" font-size="28" fill="${fg}">belum ada</text>`;
  }
  lines.forEach((s, k) => {
    out += `<text x="70" y="${1088 + k * 38}" font-family="Poppins, sans-serif" font-weight="700" font-size="30" fill="${fg}">${s.pct}% ${esc(s.name)}</text>`;
  });
  out += `<text x="830" y="1100" text-anchor="end" font-family="Chewy, Arial Rounded MT Bold, sans-serif" font-size="64" fill="${fg}">${sum.seconds.toFixed(1)}s</text>`;
  if (sum.note) {
    out += `<text x="830" y="1140" text-anchor="end" font-family="Poppins, sans-serif" font-weight="700" font-size="28" fill="${fg}">kebanyakan ${esc(sum.note)}</text>`;
  }
  out += `<text x="830" y="1172" text-anchor="end" font-family="Chewy, Arial Rounded MT Bold, sans-serif" font-size="24" fill="${accent}">earshot no. ${String(number % 10000).padStart(4, '0')}</text>`;
  // naenalie's watermark
  out += `<g transform="translate(452 1146) scale(0.5)">${KOALA}</g>`
    + `<text x="490" y="1172" font-family="Chewy, Arial Rounded MT Bold, sans-serif" font-size="24" fill="${accent}">naenalie</text>`;
  return out;
}

// ---------- the poster ----------

// opts.upto: draw only the first frames (replay)
// opts.cursor: frame where the live marker sits
// opts.fontCss: @font-face rules to embed (for saving as a picture)
export function renderPoster(allFrames, opts = {}) {
  const frames = allFrames.slice(0, opts.upto ?? allFrames.length);
  const sum = summary(frames);
  const key = frames.some(loud) ? GROUPS[sum.top].key : 'sing';
  const scheme = SCHEME[key];
  const bg = scheme.bg;
  const fg = bg === 'yellow' || bg === 'pink' || bg === 'lettuce' ? INK : COLORS.cream;
  const accent = COLORS[scheme.head];
  const number = posterNumber(allFrames);
  const rand = rng(number);
  const path = makePath(Math.max(allFrames.length, opts.cursor ?? 0, 1));
  const title = frames.some(loud) ? GROUPS[sum.top].title : 'AYO BERSUARA';

  let art = '';
  for (const e of events(frames)) {
    const k0 = Math.floor(rand() * 10);
    const ctx = {
      path, mid: sum.mid, rand, s: clamp(path.rowH / 210, 1, 1.5),
      color: (k) => colorFor(e.g, bg, k0 + k),
    };
    art += SHAPES[GROUPS[e.g].key](e, ctx);
  }

  let marker = '';
  if (opts.cursor != null) {
    const { x, y } = path.at(opts.cursor);
    marker = `<circle cx="${r1(x)}" cy="${r1(y)}" r="13" fill="${COLORS.cream}" stroke="${INK}" stroke-width="5"/>`;
  }

  const style = `<style>${opts.fontCss || ''}</style>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PW} ${PH}" width="${PW}" height="${PH}">`
    + `<defs>${style}</defs>`
    + `<rect width="${PW}" height="${PH}" fill="${COLORS[bg]}"/>`
    + doodles(rng(number ^ 0x9e3779b9), bg)
    + headline(title, accent)
    + `<path d="${path.d}" fill="none" stroke="${INK}" stroke-width="4" stroke-dasharray="2 14" stroke-linecap="round" opacity="0.55"/>`
    + art
    + marker
    + footer(sum, fg, accent, number)
    + `</svg>`;
  return { svg, width: PW, height: PH, summary: sum };
}

// A small sample of one kind of shape, for the legend on the page.
export function legendGlyph(g) {
  const frames = [];
  for (let t = 0; t < 30; t++) {
    frames.push({ p: 62 + Math.round(Math.sin(t / 4) * 3), a: 0.75, g, o: t % 10 === 0 });
  }
  const path = { rowH: 110, at: (t) => ({ x: 30 + t * 6, y: 62, row: 0 }) };
  const e = events(frames)[0];
  const rand = rng(7 + g);
  const ctx = { path, mid: 62, rand, s: 1, color: (k) => colorFor(g, 'yellow', k) };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 124">${SHAPES[GROUPS[g].key](e, ctx)}</svg>`;
}
