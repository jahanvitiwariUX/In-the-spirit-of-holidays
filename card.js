// Saves a card under a short code, and gives it back. Cards are deleted after 90 days.
const { randomInt, createHash } = require('crypto');

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEEP = 60 * 60 * 24 * 90;
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes

const redis = async (...command) => {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(command) });
  if (!r.ok) throw new Error(`storage answered ${r.status}`);
  return (await r.json()).result;
};

const int = (v, n) => (Number.isInteger(v) && v >= 0 && v < n ? v : 0);
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const clean = o => ({
  p: int(o.p, 4), r: Number.isInteger(o.r) && o.r >= 0 && o.r < 7 ? o.r : -1, g: int(o.g, 3), w: int(o.w, 3), s: int(o.s, 3), m: int(o.m, 3),
  u: /^(y:[\w-]{11}:\d{1,5}|s:(track|album|playlist):\w{22})$/.test(o.u) ? o.u : '',
  t: text(o.t, 18), f: text(o.f, 18), n: text(o.n, 240), d: /^\d{4}-\d\d-\d\d$/.test(o.d) ? o.d : '',
});

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Storage is not connected yet' });
  try {
    if (req.method === 'GET') {
      const c = String(req.query.c || '');
      const card = /^[A-Za-z0-9]{8}$/.test(c) ? await redis('GET', `card:${c}`) : null;
      return card ? res.status(200).json(JSON.parse(card)) : res.status(404).json({ error: 'No card here' });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Not allowed' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!body || typeof body !== 'object') return res.status(400).json({ error: 'No card sent' });
    // At most 60 new cards an hour from one place, so nobody can fill the storage
    const who = createHash('sha256').update(String(req.headers['x-forwarded-for'] || '').split(',')[0]).digest('hex').slice(0, 16);
    const count = await redis('INCR', `rate:${who}`);
    if (count === 1) await redis('EXPIRE', `rate:${who}`, 3600);
    if (count > 60) return res.status(429).json({ error: 'Too many cards for now' });
    const card = JSON.stringify(clean(body));
    for (let i = 0; i < 3; i++) {
      const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
      if (await redis('SET', `card:${code}`, card, 'EX', KEEP, 'NX')) return res.status(200).json({ code });
    }
    throw new Error('no free code');
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not reach the storage' });
  }
};
