// Device lock (anti-abuse): max 2 domains per account AND per device.
//
// The lock config is embedded base64-encoded in the source as requested.
// NOTE: base64 is obfuscation, not encryption — anyone can decode it.
// The real enforcement is server-side: /api/generate counts domains per
// Firebase uid and per device hash in Firestore and refuses beyond 2.
// This module only produces a stable device hash to send with generate.

const _LOCK_B64 =
  'eyJ2IjogMSwgIm1heFBlckFjY291bnQiOiAyLCAibWF4UGVyRGV2aWNlIjogMiwgInN0b3JhZ2VLZXkiOiAiZGdfZGV2aWNlX2xvY2siLCAic2FsdCI6ICJpZGluY29lZy1kZXZpY2UtbG9jay12MSJ9';

interface LockConfig {
  v: number;
  maxPerAccount: number;
  maxPerDevice: number;
  storageKey: string;
  salt: string;
}

export const LOCK: LockConfig = JSON.parse(atob(_LOCK_B64)) as LockConfig;

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fingerprintParts(): string {
  const nav = navigator as Navigator & { hardwareConcurrency?: number; deviceMemory?: number };
  return [
    nav.userAgent,
    nav.language,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    `${screen.width}x${screen.height}x${screen.colorDepth}`,
    String(nav.hardwareConcurrency || ''),
    String(nav.deviceMemory || ''),
    String(nav.maxTouchPoints || ''),
  ].join('|');
}

// Stable per-device id: persisted random id + browser fingerprint, hashed.
// Clearing site data resets the random part, which is why the server also
// limits per account and records the hash with every domain created.
export async function deviceHash(): Promise<string> {
  let stored = '';
  try {
    stored = localStorage.getItem(LOCK.storageKey) || '';
    if (!stored) {
      stored = [...crypto.getRandomValues(new Uint8Array(16))]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      localStorage.setItem(LOCK.storageKey, stored);
    }
  } catch {
    stored = 'no-storage';
  }
  return sha256Hex(`${LOCK.salt}|${stored}|${fingerprintParts()}`);
}
