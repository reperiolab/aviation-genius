# T-100 International Segment -> monthly seats and passengers by route and operating airline, for the capacity charts.
# usage: python t100i_load.py <out dir> <year> [<year> ...]      (set T100I_DIR to read already-downloaded CSV folders instead)
# Scheduled passenger service only (CLASS F), flights with seats and at least one departure. Writes SQL for intl_seat_month.
import sys, os, zipfile, subprocess, datetime
import pandas as pd
out = sys.argv[1]; years = sys.argv[2:]; os.makedirs(out, exist_ok=True)
here = os.path.dirname(os.path.abspath(__file__)); local = os.environ.get("T100I_DIR")
frames = []
for y in years:
    if local:
        frames.append(pd.read_csv(os.path.join(local, y, "T_T100I_SEGMENT_ALL_CARRIER.csv"), low_memory=False))
    else:
        z = os.path.join(out, "t100i_%s.zip" % y)
        subprocess.run([sys.executable, os.path.join(here, "get_t100.py"), "FJE", y, z], check=True)
        zf = zipfile.ZipFile(z); name = [n for n in zf.namelist() if n.upper().startswith("T_T100I")][0]
        frames.append(pd.read_csv(zf.open(name), low_memory=False)); os.remove(z)
df = pd.concat(frames)
p = df[(df.CLASS == "F") & (df.SEATS > 0) & (df.DEPARTURES_PERFORMED > 0)].copy()
p["ym"] = p.YEAR * 100 + p.MONTH
# Some one-stop flights are reported twice: once to the stop and again to the final airport with the same seats but only the
# through passengers. Where a carrier shows that pattern on a route in 3 or more months, the duplicate rows are left out.
p = p.reset_index(drop=True); p["lf_"] = p.PASSENGERS / p.SEATS; flag = pd.Series(False, index=p.index)
for side in ("ORIGIN", "DEST"):
    q_ = p[p.DEPARTURES_PERFORMED >= 8]; g_ = q_.groupby(["UNIQUE_CARRIER", "ym", "AIRCRAFT_TYPE", side, "SEATS", "DEPARTURES_PERFORMED"])
    flag.loc[q_.index[(g_.DISTANCE.transform("size") > 1) & (q_.DISTANCE > g_.DISTANCE.transform("min")) & (q_.lf_ < 0.4) & (g_.lf_.transform("max") > q_.lf_ + 0.2)]] = True
cnt = p[flag].groupby(["UNIQUE_CARRIER", "ORIGIN", "DEST"]).ym.nunique(); rep = set(cnt[cnt >= 3].index)
drop = flag & pd.Series([(c, o, d) in rep for c, o, d in zip(p.UNIQUE_CARRIER, p.ORIGIN, p.DEST)], index=p.index)
print("double-reported one-stop rows removed:", int(drop.sum()), sorted(rep), flush=True)
p = p[~drop & p.ORIGIN.notna() & p.DEST.notna() & p.UNIQUE_CARRIER.notna()].copy()
p["a"] = p[["ORIGIN", "DEST"]].min(axis=1); p["b"] = p[["ORIGIN", "DEST"]].max(axis=1)
g = p.groupby(["a", "b", "UNIQUE_CARRIER", "ym"])[["SEATS", "PASSENGERS"]].sum().reset_index()
q = lambda x: "'" + str(x).replace("'", "''") + "'"
rows = [(r.a, r.b, r.UNIQUE_CARRIER, str(int(r.ym)), int(r.SEATS), int(r.PASSENGERS)) for r in g.itertuples(index=False)]
months = sorted({r[3] for r in rows}); part = 0; n = 0
f = open(os.path.join(out, "intl_%02d.sql" % part), "w")
f.write("DELETE FROM intl_seat_month WHERE ym >= %s AND ym <= %s;\n" % (q(months[0]), q(months[-1])))
for i in range(0, len(rows), 200):
    f.write("INSERT INTO intl_seat_month (a, b, c, ym, s, p) VALUES " + ",".join("(%s,%s,%s,%s,%d,%d)" % (q(a), q(b), q(c), q(ym), s, pp) for a, b, c, ym, s, pp in rows[i:i + 200]) + ";\n")
    n += min(200, len(rows) - i)
    if n >= 60000 * (part + 1) and i + 200 < len(rows): f.close(); part += 1; f = open(os.path.join(out, "intl_%02d.sql" % part), "w")
f.write("INSERT INTO settings (k, v) VALUES ('intl_loaded', %s) ON CONFLICT(k) DO UPDATE SET v = excluded.v;\n" % q(datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") + "/" + months[-1]))
f.close()
print(len(rows), "rows", months[0], "to", months[-1], part + 1, "files")
