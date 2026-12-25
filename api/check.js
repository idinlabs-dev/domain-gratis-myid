import {
  ROOT, cleanName, validateName, cfConfigured, listRecords, json,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method tidak didukung.' });
  const name = cleanName(req.query?.name);
  const err = validateName(name);
  if (err) return json(res, 400, { available: false, error: err });
  const fqdn = `${name}.${ROOT}`;
  if (!cfConfigured()) {
    return json(res, 503, {
      available: null,
      fqdn,
      error: 'Backend belum dikonfigurasi admin (token Cloudflare belum dipasang).',
    });
  }
  try {
    const records = await listRecords(fqdn);
    return json(res, 200, { available: records.length === 0, fqdn });
  } catch {
    return json(res, 502, { available: null, fqdn, error: 'Gagal mengecek ke Cloudflare.' });
  }
}
