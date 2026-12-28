// No 0/O or 1/I/L, so codes are easy to read out loud.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomCode(length) {
  let out = '';
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < 248 && out.length < length) out += ALPHABET[b % 31];
    }
  }
  return out;
}

export async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Uniform random numbers for shuffling, from the platform's secure source.
export function secureRandom() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}

export const AVATARS = ['cat', 'bear', 'frog', 'fox', 'owl', 'panda', 'rabbit', 'tiger'];

export function send(ws, msg) {
  try { ws.send(JSON.stringify(msg)); } catch { /* already closed */ }
}

export function parse(raw) {
  if (typeof raw !== 'string' || raw.length > 4000) return null;
  try {
    const m = JSON.parse(raw);
    return m && typeof m === 'object' && typeof m.t === 'string' ? m : null;
  } catch { return null; }
}
