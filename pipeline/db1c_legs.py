# DB1C coupons -> what is on board each flight leg, with the fare split across legs by distance.
# usage: python db1c_legs.py <YYYYMM> <RELEASE> <out dir>
# Every ticket's fare (before taxes) is shared between its flights in proportion to their nonstop miles.
# A passenger is "local" on a leg when the leg is their whole trip, and "connecting" otherwise.
import sys, os, subprocess, zipfile, duckdb, datetime
ym, rel, out = sys.argv[1], sys.argv[2], sys.argv[3]; os.makedirs(out, exist_ok=True)
BASE = "https://ostrapeispubdownloadprod.blob.core.windows.net/ostrapeis-pub-download-prod/ond40/products/db1c_public"
def fetch(table):
    p = "/tmp/DB1C.%s.%s.%s.parquet" % (table, ym, rel)
    local = os.environ.get("DB1C_LOCAL")
    if local and os.path.exists(os.path.join(local, os.path.basename(p))): return os.path.join(local, os.path.basename(p))
    if not os.path.exists(p):
        z = p[:-8] + ".zip"
        subprocess.run(["curl", "-sS", "--fail", "--retry", "3", "-o", z, "%s/DB1C.%s.%s.%s.zip" % (BASE, table, ym, rel)], check=True)
        member = [n for n in zipfile.ZipFile(z).namelist() if n.endswith(".parquet")][0]
        subprocess.run(["unzip", "-o", "-q", "-j", z, member, "-d", "/tmp"], check=True); os.remove(z)
    return p
# Regional airlines that fly under a larger airline's brand. For their flights, record which brand sold each coupon.
REG_OPS = ("OO", "YX", "MQ", "9E", "OH", "PT", "QX", "YV", "G7", "C5", "ZW", "CP", "EM", "AX", "EV", "S5")
def write_opmkt(cp_path):
    c0 = duckdb.connect(); rows = c0.execute(f"""select least(Origin,Dest) a, greatest(Origin,Dest) b, OpCarrier op, MktCarrier mk, '{ym}', count(*) n from '{cp_path}'
        where Origin is not null and Dest is not null and Origin<>Dest and MktCarrier is not null and OpCarrier in {REG_OPS} and OpCarrier<>MktCarrier group by 1,2,3,4 having count(*)>=3""").fetchall()
    with open(f"{out}/{ym}_3c_leg_op_mkt.sql", "w") as f:
        f.write("DELETE FROM leg_op_mkt_month WHERE ym = '%s';\n" % ym)
        for i in range(0, len(rows), 200):
            f.write("INSERT INTO leg_op_mkt_month (a, b, op, mk, ym, n) VALUES " + ",".join("('%s','%s','%s','%s','%s',%d)" % r for r in rows[i:i + 200]) + ";\n")
    print(ym, "regional brand rows", len(rows), flush=True)
if os.environ.get("ONLY") == "opmkt":
    cp = fetch("COUPON"); write_opmkt(cp)
    if cp.startswith("/tmp/"): os.remove(cp)
    sys.exit(0)
mk, cp = fetch("MARKET"), fetch("COUPON")
write_opmkt(cp)
c = duckdb.connect(); c.execute("SET preserve_insertion_order=false"); c.execute("SET temp_directory='/tmp/duck'"); c.execute("SET memory_limit='5GB'")
c.execute(f"create temp table caps as select cast(floor(NonStopMiles/500) as int) band, quantile_cont(MktAmount,0.995) cap from '{mk}' where MktAmount-MktTax>0 group by 1")
c.execute(f"""create temp table mk as select MktID, Origin mo, Dest md, MktAmount-MktTax fare, (MktAmount-MktTax>0 and MktAmount<=cap) ok
              from '{mk}' left join caps on cast(floor(NonStopMiles/500) as int)=band where Origin is not null and Dest is not null""")
c.execute(f"""create temp table leg as
  select least(k.Origin,k.Dest) a, greatest(k.Origin,k.Dest) b, k.MktCarrier c, m.mo, m.md, m.ok,
         case when m.ok then m.fare * k.NonStopMiles / nullif(sum(k.NonStopMiles) over (partition by k.MktID),0) end rev, m.fare,
         k.NonStopMiles mi, (least(k.Origin,k.Dest)=least(m.mo,m.md) and greatest(k.Origin,k.Dest)=greatest(m.mo,m.md)) loc
  from '{cp}' k join mk m using (MktID)
  where k.Origin is not null and k.Dest is not null and k.Origin<>k.Dest and k.MktCarrier is not null and k.NonStopMiles>0""")
q = lambda s: c.execute(s).fetchall()
def write_sql(path, table, cols, rows):
    with open(path, "w") as f:
        f.write("DELETE FROM %s WHERE ym = '%s';\n" % (table, ym))
        for i in range(0, len(rows), 200):
            f.write("INSERT INTO %s (%s) VALUES %s;\n" % (table, ",".join(cols), ",".join("(" + ",".join("NULL" if v is None else ("'" + v.replace("'", "''") + "'" if isinstance(v, str) else str(round(v, 2) if isinstance(v, float) else v)) for v in r) + ")" for r in rows[i:i + 200])))
    return len(rows)
MIN = 40
n = {}
# n = sampled passengers on board, nl = of which local, nf = with a usable fare, rev = fare share for this leg, revl = same for local passengers, farel = full fare paid by local passengers (nfl of them)
n["leg_month"] = write_sql(f"{out}/{ym}_1_leg.sql", "leg_month", ["a", "b", "ym", "n", "nl", "nf", "rev", "nfl", "revl", "mi"], q(f"""
  select a,b,'{ym}',count(*),count(*) filter (where loc),count(*) filter (where ok),coalesce(sum(rev),0),count(*) filter (where ok and loc),coalesce(sum(rev) filter (where loc),0),cast(min(mi) as int)
  from leg group by a,b having count(*)>={MIN}"""))
n["leg_carrier_month"] = write_sql(f"{out}/{ym}_2_leg_carrier.sql", "leg_carrier_month", ["a", "b", "c", "ym", "n", "nl", "nf", "rev"], q(f"""
  select a,b,c,'{ym}',count(*),count(*) filter (where loc),count(*) filter (where ok),coalesce(sum(rev),0) from leg group by a,b,c having count(*)>={MIN}"""))
# where the people on each leg are really travelling: top 20 trips per leg
n["leg_od_month"] = write_sql(f"{out}/{ym}_3_leg_od.sql", "leg_od_month", ["a", "b", "o", "d", "ym", "n", "nf", "fare", "rev"], q(f"""
  select a,b,o,d,'{ym}',n,nf,fare,rev from (
    select a,b,least(mo,md) o,greatest(mo,md) d,count(*) n,count(*) filter (where ok) nf,coalesce(sum(fare) filter (where ok),0) fare,coalesce(sum(rev),0) rev,
           row_number() over (partition by a,b order by count(*) desc) rk, sum(count(*)) over (partition by a,b) tot
    from leg group by 1,2,3,4) where rk<=20 and tot>=400 and n>=5"""))
# the same by airline: top 12 trips on board for each airline on each leg
n["leg_carrier_od_month"] = write_sql(f"{out}/{ym}_3b_leg_carrier_od.sql", "leg_carrier_od_month", ["a", "b", "c", "o", "d", "ym", "n", "nf", "fare", "rev"], q(f"""
  select a,b,c,o,d,'{ym}',n,nf,fare,rev from (
    select a,b,c,least(mo,md) o,greatest(mo,md) d,count(*) n,count(*) filter (where ok) nf,coalesce(sum(fare) filter (where ok),0) fare,coalesce(sum(rev),0) rev,
           row_number() over (partition by a,b,c order by count(*) desc) rk, sum(count(*)) over (partition by a,b,c) tot
    from leg group by 1,2,3,4,5) where rk<=12 and tot>=400 and n>=5"""))
write_sql(f"{out}/{ym}_4_done.sql", "leg_months", ["ym", "release", "legs", "loaded_at"], [(ym, rel, n["leg_month"], datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"))])
print(ym, n, q("select count(*), round(sum(rev)), count(*) filter (where loc) from leg")[0], flush=True)
for p in (mk, cp):
    if p.startswith("/tmp/"): os.remove(p)
