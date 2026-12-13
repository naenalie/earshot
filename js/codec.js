// codec.js: packs a recording into a short text for the share link.
// Two bytes per frame: pitch, loudness, onset and what kind of sound the AI
// heard. Never any audio.

const VERSION = 1;

// Round a raw frame to what the link can hold, so a poster looks the same
// before and after sharing.
export function quantize(f) {
  return {
    p: f.p > 0 ? Math.max(1, Math.min(127, Math.round(f.p))) : 0,
    a: Math.round(Math.max(0, Math.min(1, f.a)) * 15) / 15,
    g: Math.max(0, Math.min(7, f.g | 0)),
    o: !!f.o,
  };
}

function toB64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

export function encode(frames) {
  const bytes = new Uint8Array(1 + frames.length * 2);
  bytes[0] = VERSION;
  frames.forEach((raw, i) => {
    const f = quantize(raw);
    bytes[1 + i * 2] = f.p | (f.o ? 128 : 0);
    bytes[2 + i * 2] = (Math.round(f.a * 15) << 4) | (f.g << 1);
  });
  return toB64(bytes);
}

export function decode(text) {
  const bytes = fromB64(text);
  if (bytes[0] !== VERSION || bytes.length % 2 !== 1) throw new Error('This link does not hold a poster.');
  const frames = [];
  for (let i = 1; i < bytes.length; i += 2) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    frames.push({ p: b0 & 127, o: (b0 & 128) !== 0, a: (b1 >> 4) / 15, g: (b1 >> 1) & 7 });
  }
  return frames;
}
