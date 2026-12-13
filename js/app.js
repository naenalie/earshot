import { FPS, MAX_SECONDS, renderPoster, legendGlyph, posterNumber } from './poster.js?v=13';
import { GROUPS } from './groups.js?v=13';
import { Listener, Player } from './audio.js?v=13';
import { encode, decode, quantize } from './codec.js?v=13';
import { loadEar } from './ear.js?v=13';

const $ = (id) => document.getElementById(id);
const posterEl = $('poster');
const statusEl = $('status');
const micBtn = $('rec');
const micLabel = $('micLabel');
const waves = [...document.querySelectorAll('.waves path')];
const bars = [...document.querySelectorAll('#aiBars li')];

const MAX_FRAMES = MAX_SECONDS * FPS;

let frames = [];
let mode = 'idle'; // idle | loading | listening | playing
let listener = null;
let player = null;
let stopTimer = null;
let raf = 0;
let lastDraw = 0;
let group = 0; // what the AI heard most recently
let groupFrom = 0; // first frame that has not had a guess yet
let listenKind = null;
const DEBUG = /debug/.test(location.search);

function draw(opts = {}) {
  posterEl.innerHTML = renderPoster(frames, opts).svg;
}

function say(html) {
  statusEl.innerHTML = html;
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2800);
}

function setLevel(level) {
  waves.forEach((w, i) => {
    w.style.opacity = level > 0.1 + Math.floor(i / 2) * 0.2 ? 1 : 0.4;
  });
}

function showGuess(rows, draws) {
  bars.forEach((li, k) => {
    const row = rows[k];
    li.querySelector('.ai-name').textContent = row ? row.name : ' ';
    li.querySelector('.ai-bar i').style.width = row ? `${Math.round(row.score * 100)}%` : '0%';
    li.querySelector('.ai-pct').textContent = row ? `${Math.round(row.score * 100)}%` : '';
  });
  $('aiDraws').textContent = draws || ' ';
}

function showSummary() {
  const { summary } = renderPoster(frames);
  showGuess(
    summary.shares.slice(0, 3).map((s) => ({ name: s.name, score: s.pct / 100 })),
    summary.shares.length ? 'that was the whole take' : '',
  );
  $('aiHead').textContent = 'the AI heard, in total';
}

function hasSomething() {
  return frames.some((f) => f.a > 0.06);
}

function refreshButtons() {
  const busy = mode !== 'idle';
  const done = !busy && hasSomething();
  $('play').disabled = !(done || mode === 'playing');
  $('share').disabled = !done;
  $('png').disabled = !done;
  $('svg').disabled = !done;
  $('again').disabled = busy || frames.length === 0;
  $('demo').disabled = busy;
  micBtn.disabled = mode === 'loading' || mode === 'playing';
  micBtn.classList.toggle('on', mode === 'listening');
  micBtn.classList.toggle('loading', mode === 'loading');
  micBtn.setAttribute('aria-label', mode === 'listening' ? 'Stop listening' : 'Start listening with your microphone');
  micLabel.textContent = mode === 'listening' ? 'tap to stop' : mode === 'loading' ? 'waking up the AI…' : 'tap the mic & make noise';
  $('play').querySelector('.tab-text').textContent = mode === 'playing' ? 'stop' : 'play it';
  $('play').classList.toggle('is-on', mode === 'playing');
  $('demo').classList.toggle('is-on', mode === 'listening' && listenKind === 'demo');
}

async function startListening(kind) {
  if (mode !== 'idle') return;
  listenKind = kind;
  mode = 'loading';
  refreshButtons();
  say('Waking up the AI. The first time it downloads about 8 MB, then your browser keeps it.');
  try {
    await loadEar();
  } catch (err) {
    console.error(err);
    mode = 'idle';
    refreshButtons();
    say('The AI could not start in this browser. A recent Chrome, Edge, Firefox or Safari should work.');
    return;
  }

  listener = new Listener();
  let demoLength = 0;
  try {
    if (kind === 'mic') {
      say('Asking for your mic…');
      await listener.useMic();
    } else {
      demoLength = await listener.useDemo();
    }
  } catch (err) {
    listener.stop();
    listener = null;
    mode = 'idle';
    refreshButtons();
    say(err && err.name === 'NotAllowedError'
      ? 'The mic is blocked. Allow it in your browser, or play the demo tune.'
      : 'No mic found here. Try the demo tune instead.');
    return;
  }

  frames = [];
  group = 0;
  groupFrom = 0;
  history.replaceState(null, '', location.pathname);
  $('aiHead').textContent = 'the AI is hearing';
  mode = 'listening';
  refreshButtons();
  draw({ cursor: 0 });

  listener.start(
    (f) => {
      frames.push(quantize({ ...f, g: group }));
      setLevel(f.level);
      const left = MAX_SECONDS - frames.length / FPS;
      say(`<span class="big">${(frames.length / FPS).toFixed(1)}s</span>${kind === 'demo' ? 'listening to the demo tune' : `listening… ${Math.ceil(left)}s left`}`);
      const now = performance.now();
      if (now - lastDraw > 90) {
        draw({ cursor: frames.length });
        lastDraw = now;
      }
      if (frames.length >= MAX_FRAMES) stopListening();
    },
    (heard) => {
      // The guess covers the last second, so fill in the frames
      // that were waiting for it.
      group = heard.group;
      const from = Math.max(groupFrom, frames.length - FPS);
      for (let i = from; i < frames.length; i++) frames[i].g = group;
      groupFrom = frames.length;
      const g = GROUPS[group];
      const quiet = heard.top.length && heard.top[0].name === 'Silence';
      showGuess(heard.top, DEBUG ? heard.debug : quiet ? 'quiet… nothing to draw' : `so it draws ${g.draws}`);
    },
  );
  if (kind === 'demo') stopTimer = setTimeout(stopListening, (demoLength + 0.6) * 1000);
}

function stopListening() {
  if (mode !== 'listening') return;
  clearTimeout(stopTimer);
  listener.stop();
  listener = null;
  mode = 'idle';
  setLevel(0);
  let end = frames.length;
  while (end > 0 && !(frames[end - 1].a > 0.06)) end--;
  frames = frames.slice(0, Math.min(frames.length, end + 4));
  draw();
  if (hasSomething()) {
    const { summary } = renderPoster(frames);
    const top = summary.shares[0];
    say(`<span class="big">${top.pct}%</span>${top.name}. That's your poster. Press play and it plays back what it heard.`);
    history.replaceState(null, '', `#v=${encode(frames)}`);
    showSummary();
  } else {
    say('It was too quiet to draw anything. Try a bit closer to the mic.');
  }
  refreshButtons();
}

async function togglePlay() {
  if (mode === 'playing') {
    stopPlaying();
    return;
  }
  if (mode !== 'idle' || !hasSomething()) return;
  player = player || new Player();
  const { startedAt, ctx } = await player.play(frames);
  mode = 'playing';
  refreshButtons();
  say('Playing it back…');
  const step = () => {
    const i = Math.floor((ctx.currentTime - startedAt) * FPS);
    if (i >= frames.length) {
      stopPlaying();
      return;
    }
    const k = Math.max(0, i);
    setLevel(frames[k] ? frames[k].a : 0);
    draw({ upto: k, cursor: k });
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function stopPlaying() {
  cancelAnimationFrame(raf);
  if (player) player.stop();
  mode = 'idle';
  setLevel(0);
  draw();
  say('Save it as a picture, or send the link so someone else can play it.');
  refreshButtons();
}

function startOver() {
  if (mode !== 'idle') return;
  frames = [];
  history.replaceState(null, '', location.pathname);
  draw();
  showGuess([], '');
  $('aiHead').textContent = 'the AI is hearing';
  say('Up to 40 seconds. Mix it up: hum, then laugh, then clap.');
  refreshButtons();
}

// ---------- saving ----------

let fontCss = null;

async function embeddedFonts() {
  if (fontCss) return fontCss;
  const load = async (file) => {
    const buf = await (await fetch(new URL(`../fonts/${file}`, import.meta.url))).arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return `data:font/woff2;base64,${btoa(bin)}`;
  };
  const [chewy, poppins] = await Promise.all([load('Chewy-400.woff2'), load('Poppins-700.woff2')]);
  fontCss = `@font-face{font-family:'Chewy';src:url(${chewy}) format('woff2')}`
    + `@font-face{font-family:'Poppins';font-weight:700;src:url(${poppins}) format('woff2')}`;
  return fontCss;
}

function svgImage(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  });
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function fileName(ext) {
  return `earshot-${String(posterNumber(frames) % 10000).padStart(4, '0')}.${ext}`;
}

export async function posterCanvas(scale = 2) {
  const { svg, width, height } = renderPoster(frames, { fontCss: await embeddedFonts() });
  const img = await svgImage(svg);
  // give the embedded fonts a moment inside the image
  await new Promise((r) => setTimeout(r, 120));
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(img.src);
  return canvas;
}

async function savePng() {
  try {
    const canvas = await posterCanvas(2);
    canvas.toBlob((blob) => {
      download(blob, fileName('png'));
      toast('Poster saved');
    }, 'image/png');
  } catch (err) {
    console.error(err);
    toast('This browser could not make the picture');
  }
}

async function saveSvg() {
  const { svg } = renderPoster(frames, { fontCss: await embeddedFonts() });
  download(new Blob([svg], { type: 'image/svg+xml' }), fileName('svg'));
  toast('Saved as SVG');
}

async function copyLink() {
  const url = `${location.origin}${location.pathname}#v=${encode(frames)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied. Whoever opens it gets your poster and can play it.');
  } catch {
    window.prompt('Copy this link:', url);
  }
}

// ---------- start ----------

function fillLegend() {
  $('legend').innerHTML = GROUPS.map((g, i) => (i === 0 ? '' : `<li><span class="g">${legendGlyph(i)}</span><b>${g.name}</b><span>${g.draws}</span></li>`)).join('')
    + `<li><span class="g">${legendGlyph(0)}</span><b>${GROUPS[0].name}</b><span>${GROUPS[0].draws}</span></li>`;
}

function loadFromLink() {
  const m = location.hash.match(/v=([A-Za-z0-9_-]+)/);
  if (!m) return false;
  try {
    frames = decode(m[1]);
    draw();
    showSummary();
    say('Someone made this poster with their voice. Press play to hear it.');
    return true;
  } catch {
    say('That link didn’t hold a poster. Make a new one.');
    return false;
  }
}

micBtn.addEventListener('click', () => (mode === 'listening' ? stopListening() : startListening('mic')));
$('demo').addEventListener('click', () => startListening('demo'));
$('play').addEventListener('click', togglePlay);
$('again').addEventListener('click', startOver);
$('png').addEventListener('click', savePng);
$('svg').addEventListener('click', saveSvg);
$('share').addEventListener('click', copyLink);
window.addEventListener('hashchange', () => {
  if (mode === 'idle') {
    loadFromLink();
    refreshButtons();
  }
});

fillLegend();
if (!loadFromLink()) draw();
refreshButtons();

// for testing from the console
window.earshot = { get frames() { return frames; }, posterCanvas, get mode() { return mode; } };
