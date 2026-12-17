# T-100 Domestic Segment -> monthly seats, passengers and departures by route, airport and operating airline.
# usage: python t100d_load.py <out dir> <year> [<year> ...]
# Scheduled passenger service only (CLASS F), flights with seats and at least one departure. Writes SQL for the lf_month table.
import sys, os, csv, io, zipfile, subprocess, collections, datetime
out = sys.argv[1]; years = sys.argv[2:]; os.makedirs(out, exist_ok=True)
agg = collections.defaultdict(lambda: [0, 0, 0])
here = os.path.dirname(os.path.abspath(__file__))
for y in years:
    z = os.path.join(out, "t100d_%s.zip" % y)
    subprocess.run([sys.executable, os.path.join(here, "get_t100.py"), "GEE", y, z], check=True)
    zf = zipfile.ZipFile(z); name = [n for n in zf.namelist() if n.upper().startswith("T_T100D")][0]
    rows = 0
    for r in csv.DictReader(io.TextIOWrapper(zf.open(name), "utf8")):
        if r["CLASS"] != "F": continue
        s, p, d = float(r["SEATS"] or 0), float(r["PASSENGERS"] or 0), float(r["DEPARTURES_PERFORMED"] or 0)
        if s <= 0 or d <= 0: continue
        ym = "%04d%02d" % (int(r["YEAR"]), int(r["MONTH"])); o, de, c = r["ORIGIN"], r["DEST"], r["UNIQUE_CARRIER"]
        if not o or not de or o == de: continue
        a, b = (o, de) if o < de else (de, o)
        for k in ("r:%s:%s" % (a, b), "x:%s:%s:%s" % (a, b, c), "a:" + o, "a:" + de, "c:" + c, "all"):  # x = route by operating airline
            v = agg[(k, ym)]; v[0] += s; v[1] += p; v[2] += d
        rows += 1
    print(y, rows, "rows kept", flush=True); os.remove(z)
months = sorted({ym for _, ym in agg})
q = lambda x: "'" + str(x).replace("'", "''") + "'"
items = sorted(agg.items()); n = 0; part = 0
def start(i):
    f = open(os.path.join(out, "lf_%02d.sql" % i), "w")
    return f
f = start(part)
f.write("DELETE FROM lf_month WHERE ym >= %s AND ym <= %s;\n" % (q(months[0]), q(months[-1])))
for i in range(0, len(items), 200):
    chunk = items[i:i + 200]
    f.write("INSERT INTO lf_month (k, ym, s, p, d) VALUES " + ",".join("(%s,%s,%d,%d,%d)" % (q(k), q(ym), v[0], v[1], v[2]) for (k, ym), v in chunk) + ";\n")
    n += len(chunk)
    if n >= 60000 * (part + 1) and i + 200 < len(items): f.close(); part += 1; f = start(part)
f.write("INSERT INTO settings (k, v) VALUES ('lf_loaded', %s) ON CONFLICT(k) DO UPDATE SET v = excluded.v;\n" % q(datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ") + "/" + months[-1]))
f.close()
print(len(items), "rows", months[0], "to", months[-1], part + 1, "files")
