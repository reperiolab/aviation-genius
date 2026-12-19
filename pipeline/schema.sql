-- Domestic O&D summary tables built from DOT DB1C Market files (40% ticket sample).
-- n = sampled tickets, nf = tickets with a usable fare, rev = fare revenue before taxes (sample, not scaled).
CREATE TABLE IF NOT EXISTS route_month (
  a TEXT NOT NULL, b TEXT NOT NULL, ym TEXT NOT NULL,
  n INTEGER, nf INTEGER, rev REAL, amt REAL, mi INTEGER, nsn INTEGER, ns_med REAL, cx_med REAL,
  w1 INTEGER, w1_med REAL, w2 INTEGER, w2_med REAL, w3 INTEGER, w3_med REAL, q TEXT,
  PRIMARY KEY (a, b, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS route_carrier_month (
  a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, ym TEXT NOT NULL,
  n INTEGER, nf INTEGER, rev REAL, nsn INTEGER, q TEXT,
  PRIMARY KEY (a, b, c, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS airport_month (
  apt TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nf INTEGER, rev REAL, mi REAL, dests INTEGER,
  PRIMARY KEY (apt, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS airport_carrier_month (
  apt TEXT NOT NULL, c TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nf INTEGER, rev REAL,
  PRIMARY KEY (apt, c, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS carrier_month (
  c TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nf INTEGER, rev REAL, amt REAL, mi REAL, nsn INTEGER, routes INTEGER, med REAL,
  PRIMARY KEY (c, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS data_months (
  ym TEXT PRIMARY KEY, release TEXT, records INTEGER, fare_records INTEGER, rev REAL, loaded_at TEXT);

-- Lookups used by the app's domestic profiles
CREATE INDEX IF NOT EXISTS route_month_b ON route_month (b, ym);
CREATE INDEX IF NOT EXISTS route_carrier_month_c ON route_carrier_month (c, ym);
CREATE INDEX IF NOT EXISTS airport_carrier_month_c ON airport_carrier_month (c, ym);

-- T-100 Domestic Segment: seats (s), passengers (p) and departures (d) by month.
-- k is 'r:AAA:BBB' for a route, 'a:AAA' for an airport, 'c:XX' for an operating airline, 'all' for the total.
CREATE TABLE IF NOT EXISTS lf_month (k TEXT NOT NULL, ym TEXT NOT NULL, s INTEGER NOT NULL, p INTEGER NOT NULL, d INTEGER NOT NULL, PRIMARY KEY (k, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);

-- From DB1C coupons: what is on board each flight leg (see pipeline/db1c_legs.py).
-- n = sampled passengers on board, nl = local (the leg is their whole trip), nf = with a usable fare,
-- rev = fare share for the leg (fare split across legs by distance), nfl/revl = the same for local passengers.
CREATE TABLE IF NOT EXISTS leg_month (a TEXT NOT NULL, b TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nl INTEGER, nf INTEGER, rev REAL, nfl INTEGER, revl REAL, mi INTEGER, PRIMARY KEY (a, b, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS leg_carrier_month (a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nl INTEGER, nf INTEGER, rev REAL, PRIMARY KEY (a, b, c, ym)) WITHOUT ROWID;
-- Where the people on a leg are really travelling (o, d = first and last airport of their trip); fare = full fares paid, rev = share for this leg.
CREATE TABLE IF NOT EXISTS leg_od_month (a TEXT NOT NULL, b TEXT NOT NULL, o TEXT NOT NULL, d TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nf INTEGER, fare REAL, rev REAL, PRIMARY KEY (a, b, o, d, ym)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS leg_months (ym TEXT PRIMARY KEY, release TEXT, legs INTEGER, loaded_at TEXT);
-- Top trips on board for each airline on each leg.
CREATE TABLE IF NOT EXISTS leg_carrier_od_month (a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, o TEXT NOT NULL, d TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, nf INTEGER, fare REAL, rev REAL, PRIMARY KEY (a, b, c, o, d, ym)) WITHOUT ROWID;
-- When each airline's tickets in a market were bought.
CREATE TABLE IF NOT EXISTS route_carrier_win_month (a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, ym TEXT NOT NULL, w1 INTEGER, w1_med REAL, w2 INTEGER, w2_med REAL, w3 INTEGER, w3_med REAL, PRIMARY KEY (a, b, c, ym)) WITHOUT ROWID;
-- Aircraft types by route and operating airline, latest 12 months of T-100 flights.
CREATE TABLE IF NOT EXISTS route_aircraft (a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, t TEXT NOT NULL, s INTEGER, d INTEGER, PRIMARY KEY (a, b, c, t)) WITHOUT ROWID;
-- International seats and passengers by route, operating airline and month (T-100 International Segment).
CREATE TABLE IF NOT EXISTS intl_seat_month (a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, ym TEXT NOT NULL, s INTEGER, p INTEGER, PRIMARY KEY (a, b, c, ym)) WITHOUT ROWID;
-- For flights operated by regional airlines: sampled passengers by the brand that sold the ticket (op = operating airline, mk = selling airline).
CREATE TABLE IF NOT EXISTS leg_op_mkt_month (a TEXT NOT NULL, b TEXT NOT NULL, op TEXT NOT NULL, mk TEXT NOT NULL, ym TEXT NOT NULL, n INTEGER, PRIMARY KEY (a, b, op, mk, ym)) WITHOUT ROWID;
-- Aircraft by route and brand, after regional flights are assigned to the brand that sold them.
CREATE TABLE IF NOT EXISTS route_aircraft_b (a TEXT NOT NULL, b TEXT NOT NULL, c TEXT NOT NULL, t TEXT NOT NULL, s INTEGER, d INTEGER, PRIMARY KEY (a, b, c, t)) WITHOUT ROWID;

-- One row per share tap, with the member and the invite code in the link (written by the worker).
CREATE TABLE IF NOT EXISTS shares (id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, email TEXT, code TEXT, kind TEXT, created_at TEXT NOT NULL);
