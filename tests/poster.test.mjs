import test from 'node:test';
import assert from 'node:assert/strict';
import { events, summary, renderPoster, legendGlyph, noteName, FPS } from '../js/poster.js';
import { groupScores, groupOfLabel, GROUPS } from '../js/groups.js';
import { encode, decode, quantize } from '../js/codec.js';

// [group, midi or 0, seconds, onset every n frames]
function take(parts) {
  const out = [];
  for (const [g, p, sec, every = 0] of parts) {
    const n = Math.round(sec * FPS);
    for (let i = 0; i < n; i++) {
      out.push(quantize({ g, p, a: g < 0 ? 0.01 : 0.6, o: every ? i % every === 0 : i === 0 }));
    }
  }
  return out.map((f) => ({ ...f, g: Math.max(0, f.g) }));
}

const QUIET = -1;
const sample = take([
  [1, 62, 1.2], [1, 67, 0.8], [QUIET, 0, 0.5],
  [4, 0, 1.0, 3], [QUIET, 0, 0.4],
  [5, 0, 0.6, 4], [QUIET, 0, 0.4],
  [3, 0, 2.6], [QUIET, 0, 0.3],
  [2, 55, 1.5], [6, 79, 1.0], [7, 0, 1.0], [0, 0, 0.5],
]);

test('labels fold into groups', () => {
  assert.equal(GROUPS[groupOfLabel('Clapping')].key, 'clap');
  assert.equal(GROUPS[groupOfLabel('Belly laugh')].key, 'laugh');
  assert.equal(GROUPS[groupOfLabel('Pop music')].key, 'sing');
  assert.equal(GROUPS[groupOfLabel('Car alarm')].key, 'other');
  const { group } = groupScores([{ categoryName: 'Silence', score: 0.9 }, { categoryName: 'Giggle', score: 0.3 }]);
  assert.equal(GROUPS[group].key, 'laugh');
  assert.equal(groupScores([{ categoryName: 'Silence', score: 0.99 }]).group, 0);
});

test('events split by kind of sound', () => {
  const ev = events(sample);
  const kinds = ev.map((e) => GROUPS[e.g].key);
  for (const k of ['sing', 'laugh', 'clap', 'talk', 'hum', 'whistle', 'breath', 'other']) assert.ok(kinds.includes(k), k);
});

test('summary adds up', () => {
  const s = summary(sample);
  assert.equal(GROUPS[s.top].key, 'talk');
  const total = s.shares.reduce((x, y) => x + y.pct, 0);
  assert.ok(total >= 98 && total <= 102, `total ${total}`);
  assert.equal(noteName(57), 'A3');
});

test('poster renders clean svg at every step', () => {
  for (let k = 0; k <= sample.length; k += 5) {
    const { svg } = renderPoster(sample, { upto: k, cursor: k });
    assert.ok(!/NaN|undefined|Infinity/.test(svg), `frame ${k}`);
  }
  const { svg } = renderPoster(sample);
  assert.ok(svg.includes('SAY IT'));
  assert.ok(svg.includes('the AI heard'));
  assert.ok(!/NaN/.test(renderPoster([]).svg));
});

test('a 40 second take still renders and fits a link', () => {
  const long = Array.from({ length: 800 }, (_, i) => quantize({ g: (i >> 5) % 8, p: 50 + (i % 25), a: 0.5, o: i % 7 === 0 }));
  assert.ok(!/NaN/.test(renderPoster(long).svg));
  assert.ok(encode(long).length < 2200);
});

test('share link gives the same poster', () => {
  const back = decode(encode(sample));
  assert.equal(renderPoster(back).svg, renderPoster(sample).svg);
});

test('legend glyphs', () => {
  GROUPS.forEach((_, g) => assert.ok(!/NaN|undefined/.test(legendGlyph(g))));
});
