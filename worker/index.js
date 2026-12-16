// Serves the static app and stores three things in D1:
//   sign-ins (email address, who gave access, contact consent), usage events
//   recorded against a random device code, and feedback.
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const TYPES = ['access', 'profile', 'ranking', 'search_nomatch', 'quiz', 'sheet', 'buy', 'surprise', 'tab', 'fare'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return json({ ok: false }, 405);
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const now = new Date().toISOString();

    if (url.pathname === '/api/access') {
      const email = clean(body.email, 160).toLowerCase();
      const answer = clean(body.answer, 120);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !answer) return json({ ok: false }, 400);
      const contact = body.contact === true ? 1 : 0;
      // One row per email address. The contact choice and its date follow the latest entry.
      await env.DB.prepare(
        `INSERT INTO users (email, referrer, contact, contact_at, policy, created_at, last_seen)
         VALUES (?1, ?2, ?3, ?4, ?5, ?4, ?4)
         ON CONFLICT(email) DO UPDATE SET referrer = ?2, contact = ?3, contact_at = ?4, policy = ?5, last_seen = ?4`
      ).bind(email, answer, contact, now, clean(body.policy, 20)).run();
      return json({ ok: true });
    }
    if (url.pathname === '/api/events') {
      const device = clean(body.device, 40);
      const events = Array.isArray(body.events) ? body.events.slice(0, 50) : [];
      if (!device || !events.length) return json({ ok: false }, 400);
      const stmt = env.DB.prepare('INSERT INTO events (device, type, key, created_at) VALUES (?, ?, ?, ?)');
      const rows = events
        .filter((e) => e && TYPES.includes(e.type))
        .map((e) => stmt.bind(device, e.type, clean(e.key, 80), now));
      if (rows.length) await env.DB.batch(rows);
      return json({ ok: true, stored: rows.length });
    }
    if (url.pathname === '/api/feedback') {
      const device = clean(body.device, 40);
      const message = clean(body.message, 1000);
      if (!message) return json({ ok: false }, 400);
      await env.DB.prepare('INSERT INTO feedback (device, message, page, created_at) VALUES (?, ?, ?, ?)')
        .bind(device || 'unknown', message, clean(body.page, 80), now).run();
      return json({ ok: true });
    }
    return json({ ok: false }, 404);
  }
};
