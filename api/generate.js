import { createHash, randomBytes } from 'node:crypto';
import {
  ROOT, cleanName, validateName, validateTarget, cfConfigured,
  listRecords, createRecord, json, rateLimited, verifyTurnstile, verifyFirebaseUser, checkQuota, bumpDevice,
} from './_lib.js';

// POST /api/generate
// { name, target, contact, purpose, agree, vercelTxt?, turnstileToken? }
// Creates <name>.idincoeg.my.id CNAME -> target, plus optional Vercel
// verification TXT at _vercel.idincoeg.my.id, plus an ownership TXT whose
// hash proves the owner token returned once to the claimant.
export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method tidak didukung.' });
  if (!cfConfigured()) {
    return json(res, 503, {
      error: 'Backend belum dikonfigurasi admin (token Cloudflare belum dipasang di Vercel). ' +
        'Sementara klaim manual ke klaim@idincoeg.my.id.',
    });
  }
  if (rateLimited(req)) {
    return json(res, 429, { error: 'Terlalu banyak percobaan dari jaringan ini. Coba lagi nanti.' });
  }

  const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
  const name = cleanName(body.name);
  const nameErr = validateName(name);
  if (nameErr) return json(res, 400, { error: nameErr });

  const { target, error: targetErr } = validateTarget(body.target);
  if (targetErr) return json(res, 400, { error: targetErr });

  const contact = String(body.contact || '').trim();
  const purpose = String(body.purpose || '').trim();
  if (contact.length < 5) return json(res, 400, { error: 'Kontak aktif wajib diisi.' });
  if (purpose.length < 5) return json(res, 400, { error: 'Keperluan wajib diisi.' });
  if (body.agree !== true) return json(res, 400, { error: 'Persetujuan aturan wajib dicentang.' });

  const fb = await verifyFirebaseUser(req);
  if (fb.required && !fb.user) {
    return json(res, 401, { error: 'Silakan register/login dulu untuk generate domain.' });
  }

  if (!(await verifyTurnstile(req, body.turnstileToken))) {
    return json(res, 400, { error: 'Verifikasi anti-bot gagal. Coba lagi.' });
  }

  const deviceHash = /^[a-f0-9]{64}$/.test(String(body.deviceHash || ''))
    ? String(body.deviceHash)
    : '';
  let quota = { enforced: false };
  if (fb.required && fb.user) {
    if (!deviceHash) {
      return json(res, 400, { error: 'Sidik perangkat tidak terbaca. Aktifkan JavaScript/penyimpanan browser.' });
    }
    quota = await checkQuota(fb.token, fb.user.uid, deviceHash);
    if (quota.error) return json(res, 403, { error: quota.error });
  }

  const fqdn = `${name}.${ROOT}`;
  try {
    const existing = await listRecords(fqdn);
    if (existing.length > 0) {
      return json(res, 409, { error: `${fqdn} sudah dipakai. Coba nama lain.` });
    }

    const created = await createRecord({ type: 'CNAME', name: fqdn, content: target });
    if (!created.data?.success) {
      return json(res, 502, { error: 'Cloudflare menolak membuat domain. Coba lagi atau klaim manual.' });
    }

    // Optional Vercel ownership TXT (value copied from the user's own
    // Vercel dashboard). Multiple TXT values may coexist at _vercel.
    let txtCreated = false;
    const vercelTxt = String(body.vercelTxt || '').trim();
    if (vercelTxt) {
      if (!/^vc-domain-verify=[a-z0-9.-]+,[a-f0-9]+$/i.test(vercelTxt)) {
        // Domain already created; report TXT problem honestly.
        return json(res, 201, {
          fqdn, target, txtCreated: false,
          warning: 'Domain jadi, tapi format TXT Vercel tidak dikenal jadi belum dipasang. ' +
            'Kirim nilai TXT dari dashboard Vercel kamu ke klaim@idincoeg.my.id.',
        });
      }
      const txt = await createRecord({ type: 'TXT', name: `_vercel.${ROOT}`, content: vercelTxt });
      txtCreated = Boolean(txt.data?.success);
    }

    // Ownership proof: return token once, store only its hash in DNS.
    const ownerToken = randomBytes(24).toString('hex');
    const hash = createHash('sha256').update(ownerToken).digest('hex');
    await createRecord({
      type: 'TXT',
      name: `_owner.${fqdn}`,
      content: `owner-sha256=${hash};contact-sha256=${createHash('sha256').update(contact.toLowerCase()).digest('hex')}` +
        (fb.user ? `;uid-sha256=${createHash('sha256').update(fb.user.uid).digest('hex')}` : ''),
    }).catch(() => {});

    if (fb.required && fb.user) {
      await bumpDevice(fb.token, deviceHash, quota.deviceCount || 0, fb.user.uid);
    }

    return json(res, 201, {
      fqdn,
      target,
      txtCreated,
      ownerToken,
      note: 'Simpan ownerToken ini baik-baik: hanya ditampilkan sekali, dipakai untuk ubah/hapus domainmu.',
      expiresNote: 'Masa aktif 1 tahun, bisa diperpanjang gratis.',
    });
  } catch {
    return json(res, 502, { error: 'Gagal menghubungi Cloudflare. Coba lagi sebentar lagi.' });
  }
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return {}; }
}
