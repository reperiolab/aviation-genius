// Serves the static app and stores three things in D1:
//   sign-ins (email address, who gave access, contact consent), usage events
//   recorded against a random device code, and feedback.
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const TYPES = ['access', 'profile', 'ranking', 'search_nomatch', 'quiz', 'sheet', 'buy', 'surprise', 'tab', 'fare', 'time', 'share', 'daily'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method === 'GET' && url.pathname.startsWith('/api/dom/')) { try { return await domestic(url, env); } catch (e) { return json({ ok: false, error: String(e && e.message || e).slice(0, 300) }, 500); } }
    // International seats and passengers by airline and month for one route (T-100 International Segment)
    if (request.method === 'GET' && url.pathname === '/api/intl/route') {
      const a = (url.searchParams.get('a') || '').toUpperCase(), b = (url.searchParams.get('b') || '').toUpperCase();
      if (!/^[A-Z0-9]{3}$/.test(a) || !/^[A-Z0-9]{3}$/.test(b)) return json({ ok: false }, 400);
      try { const x = a < b ? [a, b] : [b, a], r = await env.DB.prepare('SELECT c, ym, s, p FROM intl_seat_month WHERE a = ? AND b = ? ORDER BY ym').bind(x[0], x[1]).all();
        return new Response(JSON.stringify({ ok: true, xm: r.results }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
      } catch (e) { return json({ ok: false, xm: [] }, 200); }
    }
    if (request.method === 'GET' && url.pathname.startsWith('/api/voice/')) return voice(url, env);
    if (request.method === 'GET' && url.pathname === '/api/report') return report(url, env);
    if (request.method === 'GET' && url.pathname === '/api/invites') return invites(url, env);
    if (url.pathname === '/api/league') { try { return await league(request, url, env); } catch (e) { return json({ ok: false, error: String(e && e.message || e).slice(0, 200) }, 500); } }
    if (request.method !== 'POST') return json({ ok: false }, 405);
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const now = new Date().toISOString();

    if (url.pathname === '/api/access') {
      // Invite only. A new email address needs a valid invite code; a known one gets back in with the email alone.
      const email = clean(body.email, 160).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ ok: false, reason: 'email' }, 400);
      const contact = body.contact === true ? 1 : 0, policy = clean(body.policy, 20), device = clean(body.device, 40);
      let user = await env.DB.prepare('SELECT email, code FROM users WHERE email = ?').bind(email).first();
      if (user) {
        try { await env.DB.prepare('UPDATE users SET contact = ?, contact_at = ?, policy = ?, last_seen = ? WHERE email = ?').bind(contact, now, policy, now, email).run(); } catch (e) {}
      } else {
        const code = clean(body.code, 24).toUpperCase().replace(/\s+/g, '');
        if (!code) return json({ ok: false, reason: 'code' }, 403);
        const founder = await env.DB.prepare("SELECT v FROM settings WHERE k = 'founder_code'").first();
        let referrer = 'Founder code';
        if (!founder || founder.v !== code) {
          const inviter = await env.DB.prepare('SELECT email FROM users WHERE code = ?').bind(code).first();
          if (!inviter) return json({ ok: false, reason: 'code' }, 403);
          const used = await env.DB.prepare('SELECT count(*) n FROM users WHERE invited_by = ?').bind(code).first();
          if (used.n >= INVITES) return json({ ok: false, reason: 'used' }, 403);
          referrer = inviter.email;
        }
        await env.DB.prepare('INSERT INTO users (email, referrer, contact, contact_at, policy, created_at, last_seen, invited_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(email, referrer, contact, now, policy, now, now, code).run();
        user = { email, code: null };
      }
      let own = user.code; if (!own) { try { own = await giveCode(env, email); } catch (e) {} }
      // Link this browser's usage code to the email address, for per-person usage reports.
      if (device) { try { await env.DB.prepare('INSERT INTO devices (device, email, linked_at) VALUES (?1, ?2, ?3) ON CONFLICT(device) DO UPDATE SET email = ?2, linked_at = ?3').bind(device, email, now).run(); } catch (e) {} }
      return json({ ok: true, code: own });
    }
    if (url.pathname === '/api/events') {
      // Automated tests and preview deployments never count as usage.
      if (isTest(request, url, body)) return json({ ok: true, stored: 0, test: true });
      const device = clean(body.device, 40);
      const events = Array.isArray(body.events) ? body.events.slice(0, 50) : [];
      if (!device || !events.length) return json({ ok: false }, 400);
      const stmt = env.DB.prepare('INSERT INTO events (device, type, key, created_at) VALUES (?, ?, ?, ?)');
      const rows = events
        .filter((e) => e && TYPES.includes(e.type))
        .map((e) => stmt.bind(device, e.type, clean(e.key, 80), now));
      try { if (rows.length) await env.DB.batch(rows); } catch (e) { return json({ ok: true, stored: 0 }); }
      if (rows.length) {
        // Last seen: moved forward when a signed-in device is active, at most once every 5 minutes per person.
        try { await env.DB.prepare('UPDATE users SET last_seen = ?1 WHERE email = (SELECT email FROM devices WHERE device = ?2) AND last_seen < ?3').bind(now, device, new Date(Date.now() - 5 * 60000).toISOString()).run(); } catch (e) {}
        // Shares: one row per share with the member and the invite code that was in the link.
        const sh = events.filter((e) => e && e.type === 'share');
        if (sh.length) { try {
          const m = await member(env, device);
          await env.DB.prepare(SHARES_SQL).run();
          const ins = env.DB.prepare('INSERT INTO shares (device, email, code, kind, created_at) VALUES (?, ?, ?, ?, ?)');
          await env.DB.batch(sh.map((e) => ins.bind(device, m ? m.email : null, m ? m.code : null, clean(e.key, 80), now)));
        } catch (e) {} }
      }
      return json({ ok: true, stored: rows.length });
    }
    if (url.pathname === '/api/feedback') {
      const device = clean(body.device, 40);
      let message = clean(body.message, 1000);
      const kind = body.kind === 'issue' ? 'issue' : 'feedback';
      // Optional voice note: kept in the database, reachable only through its long random link.
      let voiceId = null;
      const au = body.audio;
      if (au && typeof au.data === 'string' && au.data.length > 200 && au.data.length <= 1300000) {
        let bin = null;
        try { bin = Uint8Array.from(atob(au.data), (c) => c.charCodeAt(0)); } catch (e) {}
        if (bin) {
          voiceId = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
          const mime = /^audio\/[a-z0-9.+-]+(;\s*codecs=[a-z0-9.,"\s-]+)?$/i.test(String(au.mime || '')) ? String(au.mime) : 'audio/webm';
          await env.DB.prepare('INSERT INTO voice (id, mime, secs, data, created_at) VALUES (?, ?, ?, ?, ?)').bind(voiceId, mime, Math.min(600, parseInt(au.secs, 10) || 0), bin.buffer, now).run();
        }
      }
      if (!message && !voiceId) return json({ ok: false }, 400);
      if (!message) message = '(voice note)';
      await env.DB.prepare('INSERT INTO feedback (device, message, page, created_at, kind, voice_id) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(device || 'unknown', message, clean(body.page, 80), now, kind, voiceId).run();
      return json({ ok: true });
    }
    return json({ ok: false }, 404);
  }
};

// ---- US domestic data (DB1C monthly summaries) ----
// Each answer is built once per data load and kept in the api_cache table.
const CODE = /^[A-Z0-9-]{2,3}$/;
let WRITES_BLOCKED = 0;
async function domestic(url, env) {
  const what = url.pathname.slice('/api/dom/'.length);
  const a = (url.searchParams.get('a') || '').toUpperCase(), b = (url.searchParams.get('b') || '').toUpperCase();
  const id = (url.searchParams.get('id') || '').toUpperCase(), cx = (url.searchParams.get('c') || '').toUpperCase();
  let key;
  if (what === 'home') key = 'home';
  else if (what === 'route' && CODE.test(a) && CODE.test(b) && a < b) key = 'route:' + a + ':' + b;
  else if (what === 'rc' && CODE.test(a) && CODE.test(b) && a < b && CODE.test(cx)) key = 'rc:' + a + ':' + b + ':' + cx;
  else if ((what === 'airport' || what === 'carrier') && CODE.test(id)) key = what + ':' + id;
  else return json({ ok: false }, 400);

  const months = (await env.DB.prepare('SELECT ym, records, fare_records, rev, loaded_at FROM data_months ORDER BY ym').all()).results;
  if (!months.length) return json({ ok: false, empty: true }, 404);
  let lfv = null; try { lfv = await env.DB.prepare("SELECT v FROM settings WHERE k = 'lf_loaded'").first(); } catch (e) {}
  let legv = null; try { legv = await env.DB.prepare('SELECT max(loaded_at) v, count(*) n FROM leg_months').first(); } catch (e) {}
  // Seats by airline come in two views: by operating airline ('x:' and 'c:' keys) and by brand ('y:' and 'b:'), where regional partners count under the airline that sold the tickets.
  let brand = null; try { brand = await env.DB.prepare("SELECT v FROM settings WHERE k = 'brand_built'").first(); } catch (e) {}
  const BX = brand ? 'y' : 'x', BC = brand ? 'b' : 'c', RA = brand ? 'route_aircraft_b' : 'route_aircraft';
  const ver = months.map((m) => m.loaded_at).sort().pop() + '/' + months.length + '/v20/' + (lfv ? lfv.v : 'nolf') + '/' + (legv ? legv.v + ':' + legv.n : 'noleg') + '/' + (brand ? brand.v : 'nobrand');
  const hit = await env.DB.prepare('SELECT body FROM api_cache WHERE k = ? AND ver = ?').bind(key, ver).first();
  const send = (body) => new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' } });
  if (hit) return send(hit.body);
  // If the database refuses writes (daily limit on the free plan), keep serving the last saved answer instead of failing.
  const stale = await env.DB.prepare('SELECT body FROM api_cache WHERE k = ?').bind(key).first();
  if (stale && WRITES_BLOCKED > Date.now()) return send(stale.body);

  const from = months.slice(-12)[0].ym, last = months[months.length - 1].ym;
  const all = async (sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
  let out = { ok: true, from, last };
  // Seats and passengers from T-100 Domestic Segment, for load factors
  const lf = async (k) => { try { return await all('SELECT ym, s, p, d FROM lf_month WHERE k = ? ORDER BY ym', k); } catch (e) { return []; } };
  const lfGroup = async (pre, min) => { try { return await all('SELECT substr(k, 3) k, sum(s) s, sum(p) p, sum(d) d FROM lf_month WHERE k >= ?1 AND k < ?2 AND ym >= ?3 AND ym <= ?4 GROUP BY k HAVING sum(s) >= ?5', pre + ':', pre + ';', from, last, min); } catch (e) { return []; } };
  if (key === 'home') {
    out.months = months.map((m) => ({ ym: m.ym, n: m.records, nf: m.fare_records, rev: m.rev }));
    // Every route with at least 1,000 sampled tickets in the 12 months (about 2,500 passengers), as compact rows [a, b, n, nf, rev, mi, nsn]
    out.routes = (await all('SELECT a, b, sum(n) n, sum(nf) nf, sum(rev) rev, min(mi) mi, sum(nsn) nsn FROM route_month WHERE ym >= ? GROUP BY a, b HAVING sum(n) >= 1000 ORDER BY n DESC LIMIT 16000', from)).map((r) => [r.a, r.b, r.n, r.nf, Math.round(r.rev), r.mi, r.nsn]);
    out.airports = await all('SELECT apt, sum(n) n, sum(nf) nf, sum(rev) rev, sum(mi) mi, max(dests) dests FROM airport_month WHERE ym >= ? GROUP BY apt ORDER BY n DESC LIMIT 250', from);
    out.carriers = await all('SELECT c, sum(n) n, sum(nf) nf, sum(rev) rev, sum(mi) mi, sum(nsn) nsn, max(routes) routes FROM carrier_month WHERE ym >= ? GROUP BY c ORDER BY n DESC LIMIT 40', from);
    // Flight legs from DB1C coupons: passengers on board, local passengers, fare share. Compact rows [a, b, n, nl, nf, rev, mi]
    try { out.legs = (await all('SELECT a, b, sum(n) n, sum(nl) nl, sum(nf) nf, sum(rev) rev, min(mi) mi FROM leg_month WHERE ym >= ? GROUP BY a, b HAVING sum(n) >= 1000 ORDER BY n DESC LIMIT 9000', from)).map((r) => [r.a, r.b, r.n, r.nl, r.nf, Math.round(r.rev), r.mi]); } catch (e) { out.legs = []; }
    // Airline on a route: on-board revenue from tickets joined to the seats the same airline operated (T-100). Compact rows [a, b, c, n, nl, nf, rev, seats, pax]
    // Kept only where the airline's ticketed passengers and the passengers it flew itself line up, so regional-partner flying does not distort RASM.
    try {
      const xs = {}; (await lfGroup(BX, 30000)).forEach((r) => { xs[r.k] = r; });
      out.legc = (await all('SELECT a, b, c, sum(n) n, sum(nl) nl, sum(nf) nf, sum(rev) rev FROM leg_carrier_month WHERE ym >= ? GROUP BY a, b, c HAVING sum(n) >= 8000 ORDER BY rev DESC LIMIT 9000', from))
        .map((r) => { const x = xs[r.a + ':' + r.b + ':' + r.c]; if (!x || !x.p) return null; const q = r.n * 2.5 / x.p; return q >= 0.5 && q <= 1.2 ? [r.a, r.b, r.c, r.n, r.nl, r.nf, Math.round(r.rev), x.s, x.p] : null; }).filter(Boolean);
    } catch (e) { out.legc = []; }
    out.hubs = [];
    for (const c of out.carriers.filter((x) => x.c !== '--' && x.c !== '99').slice(0, 10)) out.hubs.push({ c: c.c, list: await all('SELECT apt, sum(n) n, sum(rev) rev FROM airport_carrier_month WHERE c = ? AND ym >= ? GROUP BY apt ORDER BY n DESC LIMIT 6', c.c, from) });
    // Year over year for markets and airlines: the latest months that also have the same month a year earlier loaded (up to two)
    try { const have = {}; months.forEach((m) => { have[m.ym] = 1; }); const py = (ym) => String(Number(ym.slice(0, 4)) - 1) + ym.slice(4);
      const cur = months.map((m) => m.ym).filter((ym) => have[py(ym)]).slice(-2), prev = cur.map(py);
      if (cur.length) { const inl = (a) => a.map((x) => "'" + x.replace(/[^0-9]/g, '') + "'").join(','), C = 'ym IN (' + inl(cur) + ')', Pv = 'ym IN (' + inl(prev) + ')';
        const sel = 'sum(CASE WHEN ' + C + ' THEN n ELSE 0 END) n1, sum(CASE WHEN ' + C + ' THEN nf ELSE 0 END) f1, sum(CASE WHEN ' + C + ' THEN rev ELSE 0 END) r1, sum(CASE WHEN ' + Pv + ' THEN n ELSE 0 END) n0, sum(CASE WHEN ' + Pv + ' THEN nf ELSE 0 END) f0, sum(CASE WHEN ' + Pv + ' THEN rev ELSE 0 END) r0';
        out.yo = { cur, prev,
          routes: (await all('SELECT a, b, ' + sel + ' FROM route_month WHERE ym IN (' + inl(cur.concat(prev)) + ') GROUP BY a, b HAVING n1 >= 1500 AND n0 >= 1500')).map((r) => [r.a, r.b, r.n1, r.f1, Math.round(r.r1), r.n0, r.f0, Math.round(r.r0)]),
          carriers: (await all('SELECT c, ' + sel + ' FROM carrier_month WHERE ym IN (' + inl(cur.concat(prev)) + ') GROUP BY c HAVING n1 >= 20000 AND n0 >= 20000')).map((r) => [r.c, r.n1, r.f1, Math.round(r.r1), r.n0, r.f0, Math.round(r.r0)]) }; }
    } catch (e) { out.yo = null; }
    // Aircraft mix at each big airline's main airports, for quiz questions. Rows [airline, airport, aircraft type, seats]
    out.hubac = [];
    try { for (const hb of out.hubs.slice(0, 10)) { const apts = hb.list.slice(0, 5).map((x) => x.apt); if (apts.length < 2) continue;
      const rows = await all('SELECT apt, t, sum(s) s FROM (SELECT a apt, t, s FROM ' + RA + ' WHERE c = ?1 UNION ALL SELECT b apt, t, s FROM ' + RA + ' WHERE c = ?1) WHERE apt IN (' + apts.map((x) => "'" + x.replace(/[^A-Z0-9]/g, '') + "'").join(',') + ') GROUP BY apt, t HAVING sum(s) >= 20000', hb.c);
      rows.forEach((r) => out.hubac.push([hb.c, r.apt, r.t, r.s])); } } catch (e) { out.hubac = []; }
    // Routes mostly flown with lie-flat cabins: widebodies, A321s averaging under 165 seats a flight (transcontinental and XLR layouts), 757-200s under 180
    try { const FLAT = "(t IN ('624','625','626','627','637','887','889','837','696','687','339','824','343','359','335','836','819','821','882') OR (t IN ('699','721') AND 1.0 * s / d < 165) OR (t = '622' AND 1.0 * s / d < 180))";
      out.flat = (await all('SELECT a, b, c FROM ' + RA + ' GROUP BY a, b, c HAVING sum(CASE WHEN ' + FLAT + ' THEN s ELSE 0 END) >= 0.5 * sum(s) AND sum(s) >= 20000')).map((r) => r.a + '|' + r.b + '|' + r.c);
      out.flatR = (await all('SELECT a, b FROM ' + RA + ' GROUP BY a, b HAVING sum(CASE WHEN ' + FLAT + ' THEN s ELSE 0 END) >= 0.5 * sum(s) AND sum(s) >= 20000')).map((r) => r.a + '|' + r.b);
    } catch (e) { out.flat = []; out.flatR = []; }
    out.lf = await lf('all'); out.lfr = await lfGroup('r', 20000); out.lfa = await lfGroup('a', 100000); out.lfc = await lfGroup(BC, 100000); out.brand = !!brand;
  } else if (what === 'route') {
    out.months = await all('SELECT ym, n, nf, rev, mi, nsn, ns_med, cx_med, w1, w1_med, w2, w2_med, w3, w3_med FROM route_month WHERE a = ? AND b = ? ORDER BY ym', a, b);
    if (!out.months.length) return json({ ok: false }, 404);
    out.carriers = await all('SELECT c, sum(n) n, sum(nf) nf, sum(rev) rev, sum(nsn) nsn FROM route_carrier_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY c ORDER BY n DESC LIMIT 12', a, b, from);
    out.lf = await lf('r:' + a + ':' + b);
    try {
      out.leg = await all('SELECT ym, n, nl, nf, rev, nfl, revl, mi FROM leg_month WHERE a = ? AND b = ? ORDER BY ym', a, b);
      out.legc = await all('SELECT c, sum(n) n, sum(nl) nl, sum(nf) nf, sum(rev) rev FROM leg_carrier_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY c ORDER BY n DESC LIMIT 12', a, b, from);
      out.legod = await all('SELECT o, d, sum(n) n, sum(nf) nf, sum(fare) fare, sum(rev) rev FROM leg_od_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY o, d ORDER BY n DESC LIMIT 16', a, b, from);
    } catch (e) { out.leg = []; out.legc = []; out.legod = []; }
    // For the route story: seats by airline and month, each airline's trips on board, booking windows and aircraft
    try { out.xm = await all('SELECT substr(k, ?1) c, ym, s, p FROM lf_month WHERE k >= ?2 AND k < ?3 ORDER BY ym', (BX + ':' + a + ':' + b + ':').length + 1, BX + ':' + a + ':' + b + ':', BX + ':' + a + ':' + b + ';'); } catch (e) { out.xm = []; }
    { // drop airlines with a trace of seats on the route (one-off flights, or crumbs from splitting a regional's seats)
      const tot = {}; let all0 = 0; out.xm.forEach((r) => { tot[r.c] = (tot[r.c] || 0) + r.s; all0 += r.s; });
      out.xm = out.xm.filter((r) => tot[r.c] >= 0.01 * all0); }
    try { out.cods = await all('SELECT c, o, d, sum(n) n, sum(nf) nf, sum(fare) fare, sum(rev) rev FROM leg_carrier_od_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY c, o, d ORDER BY n DESC LIMIT 400', a, b, from); } catch (e) { out.cods = []; }
    try { out.cwin = await all('SELECT c, sum(w1) w1, sum(w2) w2, sum(w3) w3, sum(w1 * w1_med) m1, sum(CASE WHEN w1_med IS NULL THEN 0 ELSE w1 END) d1, sum(w2 * w2_med) m2, sum(CASE WHEN w2_med IS NULL THEN 0 ELSE w2 END) d2, sum(w3 * w3_med) m3, sum(CASE WHEN w3_med IS NULL THEN 0 ELSE w3 END) d3 FROM route_carrier_win_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY c', a, b, from); } catch (e) { out.cwin = []; }
    try { out.ac = await all('SELECT c, t, s, d FROM ' + RA + ' WHERE a = ? AND b = ? ORDER BY s DESC', a, b); } catch (e) { out.ac = []; }
    try { out.xs = await all('SELECT substr(k, ?1) c, sum(s) s, sum(p) p FROM lf_month WHERE k >= ?2 AND k < ?3 AND ym >= ?4 AND ym <= ?5 GROUP BY k', (BX + ':' + a + ':' + b + ':').length + 1, BX + ':' + a + ':' + b + ':', BX + ':' + a + ':' + b + ';', from, last); } catch (e) { out.xs = []; }
  } else if (what === 'rc') {
    out.months = await all('SELECT ym, n, nf, rev, nsn FROM route_carrier_month WHERE a = ? AND b = ? AND c = ? ORDER BY ym', a, b, cx);
    if (!out.months.length) return json({ ok: false }, 404);
    out.route = await all('SELECT ym, n, nf, rev FROM route_month WHERE a = ? AND b = ? ORDER BY ym', a, b);
    try { out.legc = await all('SELECT ym, n, nl, nf, rev FROM leg_carrier_month WHERE a = ? AND b = ? AND c = ? ORDER BY ym', a, b, cx); out.leg = await all('SELECT ym, n, nl FROM leg_month WHERE a = ? AND b = ? ORDER BY ym', a, b); } catch (e) { out.legc = []; out.leg = []; }
    // other airlines in the same O&D and on the same segment, for comparison; and this airline's top O&Ds on board
    out.peers = await all('SELECT c, sum(n) n, sum(nf) nf, sum(rev) rev, sum(nsn) nsn FROM route_carrier_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY c ORDER BY rev DESC LIMIT 8', a, b, from);
    try { out.legpeers = await all('SELECT c, sum(n) n, sum(nl) nl, sum(nf) nf, sum(rev) rev FROM leg_carrier_month WHERE a = ? AND b = ? AND ym >= ? GROUP BY c ORDER BY rev DESC LIMIT 8', a, b, from); } catch (e) { out.legpeers = []; }
    try { out.xs = await all('SELECT substr(k, ?1) c, sum(s) s, sum(p) p FROM lf_month WHERE k >= ?2 AND k < ?3 AND ym >= ?4 AND ym <= ?5 GROUP BY k', (BX + ':' + a + ':' + b + ':').length + 1, BX + ':' + a + ':' + b + ':', BX + ':' + a + ':' + b + ';', from, last); } catch (e) { out.xs = []; }
    try { out.cod = await all('SELECT o, d, sum(n) n, sum(nf) nf, sum(fare) fare, sum(rev) rev FROM leg_carrier_od_month WHERE a = ? AND b = ? AND c = ? AND ym >= ? GROUP BY o, d ORDER BY rev DESC LIMIT 12', a, b, cx, from); } catch (e) { out.cod = []; }
  } else if (what === 'airport') {
    out.months = await all('SELECT ym, n, nf, rev, mi, dests FROM airport_month WHERE apt = ? ORDER BY ym', id);
    if (!out.months.length) return json({ ok: false }, 404);
    out.routes = await all('SELECT a, b, sum(n) n, sum(nf) nf, sum(rev) rev, min(mi) mi FROM (SELECT a, b, n, nf, rev, mi FROM route_month WHERE a = ?1 AND ym >= ?2 UNION ALL SELECT a, b, n, nf, rev, mi FROM route_month WHERE b = ?1 AND ym >= ?2) GROUP BY a, b ORDER BY n DESC LIMIT 15', id, from);
    out.carriers = await all('SELECT c, sum(n) n, sum(nf) nf, sum(rev) rev FROM airport_carrier_month WHERE apt = ? AND ym >= ? GROUP BY c ORDER BY n DESC LIMIT 12', id, from);
    out.lf = await lf('a:' + id);
    // Airports with nonstop scheduled flights from here (T-100 Domestic), at least 12 departures in the period
    try { out.nonstop = await all("SELECT k, sum(s) s, sum(p) p, sum(d) d FROM lf_month WHERE (k LIKE ?1 OR k LIKE ?2) AND ym >= ?3 AND ym <= ?4 GROUP BY k HAVING sum(d) >= 12 ORDER BY s DESC", 'r:' + id + ':%', 'r:%:' + id, from, last); } catch (e) { out.nonstop = []; }
  } else {
    out.months = await all('SELECT ym, n, nf, rev, mi, nsn, routes FROM carrier_month WHERE c = ? ORDER BY ym', id);
    if (!out.months.length) return json({ ok: false }, 404);
    out.routes = await all('SELECT a, b, sum(n) n, sum(nf) nf, sum(rev) rev FROM route_carrier_month WHERE c = ? AND ym >= ? GROUP BY a, b ORDER BY n DESC LIMIT 15', id, from);
    // markets where the airline earns the most fare revenue
    out.money = await all('SELECT a, b, sum(n) n, sum(nf) nf, sum(rev) rev FROM route_carrier_month WHERE c = ? AND ym >= ? GROUP BY a, b ORDER BY rev DESC LIMIT 25', id, from);
    out.airports = await all('SELECT apt, sum(n) n, sum(nf) nf, sum(rev) rev FROM airport_carrier_month WHERE c = ? AND ym >= ? GROUP BY apt ORDER BY n DESC LIMIT 15', id, from);
    out.lf = await lf(BC + ':' + id);
  }
  const body = JSON.stringify(out);
  try { await env.DB.prepare('INSERT INTO api_cache (k, ver, body) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET ver = ?2, body = ?3').bind(key, ver, body).run(); }
  catch (e) { WRITES_BLOCKED = Date.now() + 15 * 60 * 1000; }
  return send(body);
}

// Plays one voice note. The 64-character id is the only key to it.
async function voice(url, env) {
  const id = url.pathname.slice('/api/voice/'.length);
  if (!/^[a-f0-9]{64}$/.test(id)) return json({ ok: false }, 404);
  const row = await env.DB.prepare('SELECT mime, data FROM voice WHERE id = ?').bind(id).first();
  if (!row) return json({ ok: false }, 404);
  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data);
  return new Response(bytes, { headers: { 'content-type': row.mime, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } });
}

// Usage report for the owner. Needs the private key kept in the settings table.
async function report(url, env) {
  const key = url.searchParams.get('key') || '';
  const want = await env.DB.prepare("SELECT v FROM settings WHERE k = 'report_key'").first();
  if (!want || key.length < 32 || key !== want.v) return json({ ok: false }, 404);
  const hours = Math.min(24 * 31, Math.max(1, parseInt(url.searchParams.get('hours'), 10) || 12));
  const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const all = async (sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
  const out = { ok: true, hours, since, now: new Date().toISOString() };
  out.totals = (await all("SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM users WHERE contact = 1) agreed_to_news, (SELECT count(*) FROM events) events, (SELECT count(*) FROM feedback) feedback"))[0];
  out.invite_codes = await all("SELECT u.code, u.email owner, (SELECT count(*) FROM users x WHERE x.invited_by = u.code) joined FROM users u WHERE u.code IS NOT NULL ORDER BY joined DESC, u.created_at LIMIT 200");
  out.founder_code_joined = (await all("SELECT count(*) n FROM users WHERE invited_by = (SELECT v FROM settings WHERE k = 'founder_code')"))[0].n;
  out.shares = await all("SELECT coalesce(d.email, e.device) who, e.key what, count(*) n FROM events e LEFT JOIN devices d ON d.device = e.device WHERE e.created_at >= ? AND e.type = 'share' GROUP BY who, what ORDER BY n DESC LIMIT 50", since);
  try { out.shares_by_code = await all('SELECT code, email owner, count(*) shares, max(created_at) last_share FROM shares WHERE created_at >= ? GROUP BY code, email ORDER BY shares DESC LIMIT 200', since); } catch (e) { out.shares_by_code = []; }
  out.new_users = await all('SELECT email, referrer, contact, created_at FROM users WHERE created_at >= ? ORDER BY created_at', since);
  out.active_users = await all(`SELECT coalesce(d.email, 'not signed in: ' || e.device) who, count(*) actions,
      round(sum(CASE WHEN e.type = 'time' THEN CAST(e.key AS REAL) ELSE 0 END) / 60.0, 1) minutes,
      sum(e.type = 'profile') profiles, sum(e.type = 'ranking') rankings, sum(e.type = 'quiz') quiz_answers, sum(e.type = 'fare') fare_checks,
      sum(e.type = 'buy') upgrade_taps, min(e.created_at) first_seen, max(e.created_at) last_seen
    FROM events e LEFT JOIN devices d ON d.device = e.device WHERE e.created_at >= ? GROUP BY who ORDER BY minutes DESC, actions DESC LIMIT 100`, since);
  out.top_pages = await all("SELECT type, key, count(*) opens, count(DISTINCT device) people FROM events WHERE created_at >= ? AND type IN ('profile', 'ranking') GROUP BY type, key ORDER BY opens DESC LIMIT 25", since);
  out.by_type = await all("SELECT type, count(*) n, count(DISTINCT device) people FROM events WHERE created_at >= ? AND type <> 'time' GROUP BY type ORDER BY n DESC", since);
  out.tabs = await all("SELECT key tab, count(*) n FROM events WHERE created_at >= ? AND type = 'tab' GROUP BY key ORDER BY n DESC", since);
  out.quiz = await all("SELECT key, count(*) n FROM events WHERE created_at >= ? AND type = 'quiz' GROUP BY key ORDER BY n DESC LIMIT 30", since);
  out.upgrade_moments = await all("SELECT type, key, count(*) n FROM events WHERE created_at >= ? AND type IN ('sheet', 'buy') GROUP BY type, key ORDER BY n DESC LIMIT 20", since);
  out.searches_with_no_result = await all("SELECT key, count(*) n FROM events WHERE created_at >= ? AND type = 'search_nomatch' GROUP BY key ORDER BY n DESC LIMIT 20", since);
  out.fare_checks = await all("SELECT key, created_at FROM events WHERE created_at >= ? AND type = 'fare' ORDER BY created_at DESC LIMIT 30", since);
  out.feedback = (await all('SELECT f.kind, f.message, f.page, f.created_at, f.voice_id, v.secs voice_seconds, d.email FROM feedback f LEFT JOIN voice v ON v.id = f.voice_id LEFT JOIN devices d ON d.device = f.device WHERE f.created_at >= ? ORDER BY f.created_at', since))
    .map((r) => ({ ...r, voice_link: r.voice_id ? url.origin + '/api/voice/' + r.voice_id : null, voice_id: undefined }));
  return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

// ---- invites ----
const INVITES = 5;
// Each person's invite code is an aircraft code, so it is short and easy to say. The first people in get one each from this list; after that, a list code with a digit added.
const PLANE_CODES = ['737', '738', '739', '321', '320', '319', '318', '787', '788', '789', '777', '772', '773', '77W', '757', '752', '753', '767', '763', '764', '350', '359', '351', '330', '332', '333', '339', '380', '388', '220', '221', '223', '717', '175', '190', '195', '170', '145', 'CR9', 'CR7', 'CRJ', 'E75', 'E90', '32N', '32Q', '7M8', '7M9', '744', '748', '74H', '727', '707', 'DC9', 'DC3', 'M80', 'M90', 'L10', '340', '343', '346', 'ATR', 'AT7', 'DH4', 'Q40', 'SF3', '146', 'F10', 'F70', 'E95', '290', '295', '32X'];
async function giveCode(env, email, replace) {
  const founder = await env.DB.prepare("SELECT v FROM settings WHERE k = 'founder_code'").first();
  for (let t = 0; t < 6; t++) {
    const used = {}; (await env.DB.prepare('SELECT code FROM users WHERE code IS NOT NULL').all()).results.forEach((r) => { used[r.code] = 1; }); if (founder) used[founder.v] = 1;
    let code = PLANE_CODES.filter((c) => !used[c])[0];
    if (!code) { for (let n = 2; n < 60 && !code; n++) code = PLANE_CODES.map((c) => c + n).filter((c) => !used[c])[0]; }
    if (!code) return null;
    try { await env.DB.prepare('UPDATE users SET code = ?1 WHERE email = ?2 AND (code IS NULL' + (replace ? ' OR code = ?3' : ' AND ?3 IS NULL') + ')').bind(code, email, replace || null).run(); } catch (e) { continue; }
    const row = await env.DB.prepare('SELECT code FROM users WHERE email = ?').bind(email).first();
    if (row && row.code === code) return code;
    if (row && row.code && !replace) return row.code;
  }
  return null;
}
const SHARES_SQL = 'CREATE TABLE IF NOT EXISTS shares (id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, email TEXT, code TEXT, kind TEXT, created_at TEXT NOT NULL)';
// Requests from automated browsers, from a client that says it is a test, or to a preview deployment.
function isTest(request, url, body) {
  const ua = request.headers.get('user-agent') || '';
  if (request.headers.get('x-ag-test') || (body && body.test === true)) return true;
  if (/HeadlessChrome|Playwright|Puppeteer|PhantomJS|Selenium|Lighthouse|Cypress|bot\b|crawler|spider/i.test(ua)) return true;
  return /^[^.]+-aviation-genius\./.test(url.hostname) || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}
// The member behind a device and the invite code their share links carry (the owner shares the founder code).
async function member(env, device) {
  const d = await env.DB.prepare('SELECT email FROM devices WHERE device = ?').bind(device).first();
  if (!d) return null;
  const u = await env.DB.prepare('SELECT email, code FROM users WHERE email = ?').bind(d.email).first();
  if (!u) return null;
  const owner = await env.DB.prepare("SELECT v FROM settings WHERE k = 'owner_email'").first();
  if (owner && owner.v.split(',').includes(u.email)) { const f = await env.DB.prepare("SELECT v FROM settings WHERE k = 'founder_code'").first(); return { email: u.email, code: f ? f.v : u.code }; }
  return { email: u.email, code: u.code };
}
// A signed-in browser asks for its own invite code and how many invites are left.
async function invites(url, env) {
  const device = clean(url.searchParams.get('device'), 40);
  const d = device && await env.DB.prepare('SELECT email FROM devices WHERE device = ?').bind(device).first();
  if (!d) return json({ ok: false }, 404);
  const u = await env.DB.prepare('SELECT email, code FROM users WHERE email = ?').bind(d.email).first();
  if (!u) return json({ ok: false }, 404);
  const owner = await env.DB.prepare("SELECT v FROM settings WHERE k = 'owner_email'").first();
  if (owner && owner.v.split(',').includes(u.email)) {
    const f = await env.DB.prepare("SELECT v FROM settings WHERE k = 'founder_code'").first();
    const used = await env.DB.prepare('SELECT count(*) n FROM users WHERE invited_by = ?').bind(f ? f.v : '').first();
    return new Response(JSON.stringify({ ok: true, code: f ? f.v : null, unlimited: true, used: used.n }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
  let code = u.code || await giveCode(env, u.email);
  if (code && code.indexOf('-') >= 0) { const was = await env.DB.prepare('SELECT count(*) n FROM users WHERE invited_by = ?').bind(code).first(); if (!was.n) code = (await giveCode(env, u.email, code)) || code; }
  const used = await env.DB.prepare('SELECT count(*) n FROM users WHERE invited_by = ?').bind(code).first();
  return new Response(JSON.stringify({ ok: true, code, used: used.n, left: Math.max(0, INVITES - used.n) }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

// Quiz league: a nickname and a points total per device. Only devices that have entered the app can post a score.
async function league(request, url, env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS quiz_league (device TEXT PRIMARY KEY, nick TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0, updated_at TEXT)').run();
  let device = clean(url.searchParams.get('device'), 40);
  if (request.method === 'POST') {
    const b = await request.json().catch(() => ({})); device = clean(b.device, 40);
    const known = device && await env.DB.prepare('SELECT email FROM devices WHERE device = ?').bind(device).first();
    if (!known) return json({ ok: false }, 403);
    const nick = String(b.nick || '').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);
    const points = Math.max(0, Math.min(1000000, Math.floor(Number(b.points) || 0)));
    if (nick.length < 2) return json({ ok: false, error: 'nick' }, 400);
    const prev = await env.DB.prepare('SELECT points FROM quiz_league WHERE device = ?').bind(device).first();
    // points can only grow, and by a bounded step per update, so a single request cannot post an arbitrary score
    const next = prev ? Math.max(prev.points, Math.min(points, prev.points + 500)) : Math.min(points, 500);
    await env.DB.prepare('INSERT INTO quiz_league (device, nick, points, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(device) DO UPDATE SET nick = ?2, points = ?3, updated_at = ?4').bind(device, nick, next, new Date().toISOString()).run();
  }
  const top = (await env.DB.prepare('SELECT nick, points, device FROM quiz_league ORDER BY points DESC, updated_at ASC LIMIT 20').all()).results;
  const me = device ? await env.DB.prepare('SELECT nick, points FROM quiz_league WHERE device = ?').bind(device).first() : null;
  const rank = me ? (await env.DB.prepare('SELECT count(*) n FROM quiz_league WHERE points > ?').bind(me.points).first()).n + 1 : null;
  const total = (await env.DB.prepare('SELECT count(*) n FROM quiz_league').first()).n;
  return new Response(JSON.stringify({ ok: true, top: top.map((r) => ({ nick: r.nick, points: r.points, me: !!device && r.device === device })), me, rank, total }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
