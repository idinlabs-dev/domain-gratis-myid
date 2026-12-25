// Shared helpers for the free-domain backend.
// Env required in Vercel (never in chat / repo):
//   CF_API_TOKEN  - Cloudflare API token scoped ONLY to Zone > DNS > Edit
//                   for the idincoeg.my.id zone.
//   CF_ZONE_ID    - zone id of idincoeg.my.id
// Optional:
//   TURNSTILE_SECRET_KEY - enables Cloudflare Turnstile verification.

export const ROOT = 'idincoeg.my.id';

export const RESERVED = new Set([
  'www', 'mail', 'admin', 'login', 'signin', 'verify', 'wallet', 'password',
  'recovery', 'support', 'security', 'account', 'auth', 'bank', 'api', 'ftp',
  'smtp', 'pop', 'imap', 'ns1', 'ns2', 'klaim', 'gratis', 'domaingratis',
  'muse', 'seru', 'tes', 'ah', 'root', 'cdn', 'static', 'assets', 'blog',
  'shop', 'store', '_vercel', '_owner',
]);

const SENSITIVE = [
  'login', 'signin', 'verify', 'wallet', 'password', 'recovery', 'support',
  'security', 'account', 'auth', 'bank', 'otp', 'pin', 'dana', 'ovo',
  'gopay', 'bca', 'bri', 'mandiri', 'judi', 'slot', 'casino', 'pinjol',
];

// Only reputable static/hosting targets. Arbitrary IPs / tunnels are refused
// so free names cannot be pointed at phishing kits.
const ALLOWED_TARGET_SUFFIXES = [
  '.vercel-dns-017.com',
  '.vercel-dns.com',
  'cname.vercel-dns.com',
  '.vercel.app',
  '.netlify.app',
  '.github.io',
  '.pages.dev',
  '.web.app',
  '.firebaseapp.com',
];

export function cleanName(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
}

export function validateName(name) {
  if (name.length < 3) return 'Nama minimal 3 huruf.';
  if (name.length > 30) return 'Nama maksimal 30 huruf.';
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name)) {
    return 'Nama hanya boleh huruf kecil, angka, dan tanda hubung di tengah.';
  }
  if (RESERVED.has(name)) return `Nama "${name}" dilarang/dipakai admin. Coba nama lain.`;
  if (SENSITIVE.some((w) => name.includes(w))) {
    return 'Nama mengandung kata sensitif yang dilarang. Coba nama lain.';
  }
  return '';
}

export function validateTarget(target) {
  const t = String(target || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(t)) {
    return { error: 'Target harus berupa hostname, contoh: tokoanda.vercel.app atau target CNAME dari Vercel.' };
  }
  if (t === ROOT || t.endsWith('.' + ROOT)) {
    return { error: 'Target tidak boleh menunjuk ke induk yang sama.' };
  }
  const ok = ALLOWED_TARGET_SUFFIXES.some((s) => t === s.replace(/^\./, '') || t.endsWith(s));
  if (!ok) {
    return {
      error:
        'Target belum didukung. Yang bisa: Vercel, Netlify, GitHub Pages, Cloudflare Pages, Firebase. ' +
        'Untuk target lain, klaim manual ke klaim@idincoeg.my.id.',
    };
  }
  return { target: t };
}

export function cfConfigured() {
  return Boolean(process.env.CF_API_TOKEN && process.env.CF_ZONE_ID);
}

export async function cf(path, options = {}) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.CF_API_TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

export async function listRecords(name) {
  const zone = process.env.CF_ZONE_ID;
  const { data } = await cf(
    `/zones/${zone}/dns_records?name=${encodeURIComponent(name)}&per_page=100`,
  );
  return data?.result || [];
}

export async function createRecord(body) {
  const zone = process.env.CF_ZONE_ID;
  return cf(`/zones/${zone}/dns_records`, {
    method: 'POST',
    body: JSON.stringify({ ttl: 300, proxied: false, ...body }),
  });
}

export function json(res, status, body) {
  res.status(status).setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

// Best-effort per-instance rate limit. Real protection also comes from the
// target allowlist + reserved names + optional Turnstile.
const hits = new Map();
export function rateLimited(req, limit = 5, windowMs = 60 * 60 * 1000) {
  const ip =
    (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'unknown';
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) return true;
  arr.push(now);
  hits.set(ip, arr);
  return false;
}

export async function verifyTurnstile(req, token) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // not configured yet
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token });
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body,
  });
  const data = await res.json().catch(() => ({}));
  return Boolean(data.success);
}

// When FIREBASE_API_KEY is set in Vercel, /api/generate requires a valid
// Firebase ID token (user must register/login first). Verified through
// Identity Toolkit accounts:lookup; no service-account key needed.
export async function verifyFirebaseUser(req) {
  const apiKey = process.env.FIREBASE_API_KEY;
  if (!apiKey) return { required: false, user: null };
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return { required: true, user: null };
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      },
    );
    const data = await res.json().catch(() => ({}));
    const user = data?.users?.[0];
    if (!user?.localId) return { required: true, user: null };
    // Registration is Gmail-only (Google OAuth or Gmail email/password).
    if (!/@(gmail\.com|googlemail\.com)$/i.test(user.email || '')) {
      return { required: true, user: null };
    }
    return { required: true, token, user: { uid: user.localId, email: user.email || '' } };
  } catch {
    return { required: true, user: null };
  }
}

// Quota: max 2 domains per account (Firebase uid) and per device hash.
// Enforced server-side against Firestore via REST using the caller's own
// ID token, so browser tampering/base64 decoding cannot bypass it.
// Requires FIREBASE_PROJECT_ID env. If unset, quota check is skipped
// (pre-Firebase stage) and the caller must not claim it is enforced.
export const MAX_PER_ACCOUNT = 2;
export const MAX_PER_DEVICE = 2;

async function firestore(token, path, options = {}) {
  const project = process.env.FIREBASE_PROJECT_ID;
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents${path}`,
    {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    },
  );
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

export async function checkQuota(token, uid, deviceHash) {
  if (!process.env.FIREBASE_PROJECT_ID) return { enforced: false };
  // Per-account count
  const q = await firestore(token, ':runQuery', {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'domains' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'uid' },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
        select: { fields: [{ fieldPath: 'fqdn' }] },
      },
    }),
  });
  const accountCount = Array.isArray(q.data)
    ? q.data.filter((r) => r.document).length
    : 0;
  if (accountCount >= MAX_PER_ACCOUNT) {
    return {
      enforced: true,
      error: `Kuota akun habis: maksimal ${MAX_PER_ACCOUNT} domain per akun Gmail.`,
    };
  }
  // Per-device count
  let deviceCount = 0;
  if (deviceHash) {
    const d = await firestore(token, `/devices/${deviceHash}`);
    deviceCount = Number(d.data?.fields?.count?.integerValue || 0);
    // Device lock: a device is bound to the first account that used it.
    // Registering with another email on the same device is refused.
    const boundUid = d.data?.fields?.uid?.stringValue || '';
    if (boundUid && boundUid !== uid) {
      return {
        enforced: true,
        error: 'Perangkat ini sudah terikat akun Gmail lain. Satu perangkat hanya untuk satu akun.',
      };
    }
    if (deviceCount >= MAX_PER_DEVICE) {
      return {
        enforced: true,
        error: `Kuota perangkat habis: maksimal ${MAX_PER_DEVICE} domain per device.`,
      };
    }
  }
  return { enforced: true, accountCount, deviceCount };
}

export async function bumpDevice(token, deviceHash, currentCount, uid) {
  if (!process.env.FIREBASE_PROJECT_ID || !deviceHash) return;
  await firestore(
    token,
    `/devices/${deviceHash}?updateMask.fieldPaths=count&updateMask.fieldPaths=updatedAt&updateMask.fieldPaths=uid`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        fields: {
          count: { integerValue: String((currentCount || 0) + 1) },
          uid: { stringValue: uid || '' },
          updatedAt: { timestampValue: new Date().toISOString() },
        },
      }),
    },
  ).catch(() => {});
}
