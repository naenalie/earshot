import { FPS, MAX_SECONDS, renderPoster, legendGlyph, posterNumber } from './poster.js?v=15';
import { GROUPS } from './groups.js?v=15';
import { Listener, Player } from './audio.js?v=15';
import { encode, decode, quantize } from './codec.js?v=15';
import { loadEar } from './ear.js?v=15';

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
    summary.shares.length ? 'itu semua rekamanmu' : '',
  );
  $('aiHead').textContent = 'total yang didengar AI';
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
  micBtn.setAttribute('aria-label', mode === 'listening' ? 'Berhenti mendengarkan' : 'Mulai mendengarkan lewat mikrofonmu');
  micLabel.textContent = mode === 'listening' ? 'ketuk untuk berhenti' : mode === 'loading' ? 'membangunkan AI…' : 'ketuk mik & bersuaralah';
  $('play').querySelector('.tab-text').textContent = mode === 'playing' ? 'stop' : 'putar';
  $('play').classList.toggle('is-on', mode === 'playing');
  $('demo').classList.toggle('is-on', mode === 'listening' && listenKind === 'demo');
}

async function startListening(kind) {
  if (mode !== 'idle') return;
  listenKind = kind;
  mode = 'loading';
  refreshButtons();
  say('Membangunkan AI. Pertama kali, ia mengunduh sekitar 8 MB, lalu browsermu menyimpannya.');
  try {
    await loadEar();
  } catch (err) {
    console.error(err);
    mode = 'idle';
    refreshButtons();
    say('AI-nya tidak bisa jalan di browser ini. Coba Chrome, Edge, Firefox atau Safari versi baru.');
    return;
  }

  listener = new Listener();
  let demoLength = 0;
  try {
    if (kind === 'mic') {
      say('Minta izin mikrofon…');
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
      ? 'Mikrofonnya diblokir. Izinkan di browsermu, atau putar lagu demo.'
      : 'Mikrofon tidak ditemukan. Coba lagu demo saja.');
    return;
  }

  frames = [];
  group = 0;
  groupFrom = 0;
  history.replaceState(null, '', location.pathname);
  $('aiHead').textContent = 'AI sedang mendengar';
  mode = 'listening';
  refreshButtons();
  draw({ cursor: 0 });

  listener.start(
    (f) => {
      frames.push(quantize({ ...f, g: group }));
      setLevel(f.level);
      const left = MAX_SECONDS - frames.length / FPS;
      say(`<span class="big">${(frames.length / FPS).toFixed(1)}s</span>${kind === 'demo' ? 'mendengarkan lagu demo' : `mendengarkan… sisa ${Math.ceil(left)} detik`}`);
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
      const quiet = heard.top.length && heard.top[0].name === 'Hening';
      showGuess(heard.top, DEBUG ? heard.debug : quiet ? 'sepi… belum ada yang digambar' : `jadi digambar: ${g.draws}`);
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
    say(`<span class="big">${top.pct}%</span>${top.name}. Itu postermu. Tekan putar untuk mendengar ulang apa yang ditangkap AI.`);
    history.replaceState(null, '', `#v=${encode(frames)}`);
    showSummary();
  } else {
    say('Terlalu pelan untuk digambar. Coba lebih dekat ke mik.');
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
  say('Memutar ulang…');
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
  say('Simpan sebagai gambar, atau kirim link-nya supaya orang lain bisa memutarnya.');
  refreshButtons();
}

function startOver() {
  if (mode !== 'idle') return;
  frames = [];
  history.replaceState(null, '', location.pathname);
  draw();
  showGuess([], '');
  $('aiHead').textContent = 'AI sedang mendengar';
  say('Maksimal 40 detik. Campur saja: bersenandung, tertawa, lalu tepuk tangan.');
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
      toast('Poster tersimpan');
    }, 'image/png');
  } catch (err) {
    console.error(err);
    toast('Browser ini tidak bisa membuat gambarnya');
  }
}

async function saveSvg() {
  const { svg } = renderPoster(frames, { fontCss: await embeddedFonts() });
  download(new Blob([svg], { type: 'image/svg+xml' }), fileName('svg'));
  toast('Tersimpan sebagai SVG');
}

async function copyLink() {
  const url = `${location.origin}${location.pathname}#v=${encode(frames)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Link disalin. Siapa pun yang membukanya akan melihat postermu dan bisa memutarnya.');
  } catch {
    window.prompt('Salin link ini:', url);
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
    say('Seseorang membuat poster ini dengan suaranya. Tekan putar untuk mendengarnya.');
    return true;
  } catch {
    say('Link itu tidak berisi poster. Yuk bikin yang baru.');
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
