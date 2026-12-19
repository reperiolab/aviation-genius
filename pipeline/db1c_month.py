"""Pull one month of DOT DB1C Market data straight from the DOT server and turn it into
small summary tables, written as SQL files ready to load into the Cloudflare D1 database.

Usage: python pipeline/db1c_month.py 202608 17NOV2026 out/
"""
import datetime, json, os, subprocess, sys, zipfile
import duckdb

BLOB = "https://ostrapeispubdownloadprod.blob.core.windows.net/ostrapeis-pub-download-prod/ond40/products/db1c_public"
MIN_TICKETS = 40          # a route or route-airline needs this many sampled tickets in the month
Q19 = "[" + ",".join(str(i / 20) for i in range(1, 20)) + "]"

def lit(v):
    if v is None: return "NULL"
    if isinstance(v, (list, tuple)): return "'" + json.dumps([None if x is None else round(x) for x in v]) + "'"
    if isinstance(v, float): return repr(round(v, 2))
    if isinstance(v, int): return str(v)
    return "'" + str(v).replace("'", "''") + "'"

def write_sql(path, table, cols, rows, ym):
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"DELETE FROM {table} WHERE ym = '{ym}';\n")
        for i in range(0, len(rows), 200):
            vals = ",\n".join("(" + ",".join(lit(v) for v in r) + ")" for r in rows[i:i + 200])
            f.write(f"INSERT INTO {table} ({','.join(cols)}) VALUES\n{vals};\n")
    return len(rows)

def main(ym, release, out):
    os.makedirs(out, exist_ok=True)
    name = f"DB1C.MARKET.{ym}.{release}"
    zpath, ppath = f"/tmp/{name}.zip", f"/tmp/{name}.parquet"
    if not os.path.exists(ppath):
        subprocess.run(["curl", "-sSfL", "--retry", "3", "-o", zpath, f"{BLOB}/{name}.zip"], check=True)
        member = [n for n in zipfile.ZipFile(zpath).namelist() if n.endswith(".parquet")][0]
        subprocess.run(["unzip", "-o", "-q", "-j", zpath, member, "-d", "/tmp"], check=True)
        os.remove(zpath)
    c = duckdb.connect()
    c.execute("SET preserve_insertion_order=false")
    c.execute(f"create temp table caps as select cast(floor(NonStopMiles/500) as int) band, quantile_cont(MktAmount,0.995) cap from '{ppath}' where MktAmount-MktTax>0 group by 1")
    c.execute(f"""create temp view m as
      select Origin o, Dest d, least(Origin,Dest) a, greatest(Origin,Dest) b, MktCarrier c, Nonstop ns, PurchaseWindowGroup pw,
             MktAmount amt, MktAmount-MktTax fare, NonStopMiles mi, (MktAmount-MktTax>0 and MktAmount<=cap) ok
      from '{ppath}' left join caps on cast(floor(NonStopMiles/500) as int)=band
      where Origin is not null and Dest is not null and MktCarrier is not null""")
    q = lambda s: c.execute(s).fetchall()
    n = {}
    n["route_month"] = write_sql(f"{out}/{ym}_1_route.sql", "route_month",
        ["a","b","ym","n","nf","rev","amt","mi","nsn","ns_med","cx_med","w1","w1_med","w2","w2_med","w3","w3_med","q"], q(f"""
        select a,b,'{ym}',count(*),count(*) filter (where ok),sum(fare) filter (where ok),sum(amt) filter (where ok),cast(min(mi) as int),
          count(*) filter (where ns=1), median(amt) filter (where ok and ns=1), median(amt) filter (where ok and ns=0),
          count(*) filter (where pw='21AP'), median(amt) filter (where ok and pw='21AP'),
          count(*) filter (where pw='2290'), median(amt) filter (where ok and pw='2290'),
          count(*) filter (where pw='91UP'), median(amt) filter (where ok and pw='91UP'),
          quantile_cont(amt,{Q19}) filter (where ok) from m group by a,b having count(*)>={MIN_TICKETS}"""), ym)
    n["route_carrier_month"] = write_sql(f"{out}/{ym}_2_route_carrier.sql", "route_carrier_month",
        ["a","b","c","ym","n","nf","rev","nsn","q"], q(f"""
        select a,b,c,'{ym}',count(*),count(*) filter (where ok),sum(fare) filter (where ok),count(*) filter (where ns=1),
          quantile_cont(amt,[0.1,0.25,0.5,0.75,0.9]) filter (where ok) from m group by a,b,c having count(*)>={MIN_TICKETS}"""), ym)
    # When each airline's tickets in a market were bought (purchase window), with the typical fare in each window
    n["route_carrier_win_month"] = write_sql(f"{out}/{ym}_2b_route_carrier_win.sql", "route_carrier_win_month",
        ["a","b","c","ym","w1","w1_med","w2","w2_med","w3","w3_med"], q(f"""
        select a,b,c,'{ym}',
          count(*) filter (where pw='21AP'), median(amt) filter (where ok and pw='21AP'),
          count(*) filter (where pw='2290'), median(amt) filter (where ok and pw='2290'),
          count(*) filter (where pw='91UP'), median(amt) filter (where ok and pw='91UP')
        from m group by a,b,c having count(*)>={MIN_TICKETS}"""), ym)
    n["airport_month"] = write_sql(f"{out}/{ym}_3_airport.sql", "airport_month", ["apt","ym","n","nf","rev","mi","dests"], q(f"""
        select apt,'{ym}',count(*),count(*) filter (where ok),sum(fare) filter (where ok),sum(mi),count(distinct other)
        from (select o apt, d other, ok, fare, mi from m union all select d, o, ok, fare, mi from m) group by apt"""), ym)
    n["airport_carrier_month"] = write_sql(f"{out}/{ym}_4_airport_carrier.sql", "airport_carrier_month", ["apt","c","ym","n","nf","rev"], q(f"""
        select apt,c,'{ym}',count(*),count(*) filter (where ok),sum(fare) filter (where ok)
        from (select o apt, c, ok, fare from m union all select d, c, ok, fare from m) group by apt,c having count(*)>={MIN_TICKETS}"""), ym)
    n["carrier_month"] = write_sql(f"{out}/{ym}_5_carrier.sql", "carrier_month", ["c","ym","n","nf","rev","amt","mi","nsn","routes","med"], q(f"""
        select c,'{ym}',count(*),count(*) filter (where ok),sum(fare) filter (where ok),sum(amt) filter (where ok),sum(mi),
          count(*) filter (where ns=1),count(distinct a||b),median(amt) filter (where ok) from m group by c"""), ym)
    tot = q("select count(*), count(*) filter (where ok), sum(fare) filter (where ok) from m")[0]
    with open(f"{out}/{ym}_6_done.sql", "w") as f:
        f.write(f"INSERT OR REPLACE INTO data_months (ym, release, records, fare_records, rev, loaded_at) VALUES ('{ym}','{release}',{tot[0]},{tot[1]},{tot[2]:.0f},'{datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}');\n")
    os.remove(ppath)
    print(ym, release, "records", tot[0], "fare records", tot[1], "rows written", n, flush=True)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "out")
