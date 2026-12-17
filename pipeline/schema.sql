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
