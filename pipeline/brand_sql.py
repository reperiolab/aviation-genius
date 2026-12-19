# Writes the SQL that assigns T-100 seats flown by regional airlines to the brand that sold the tickets.
# Route keys 'x:A:B:C' (operating airline) become 'y:A:B:C' (brand); airline keys 'c:C' become 'b:C'.
# Mix per route and regional from leg_op_mkt_month over every loaded month; where a route has fewer than 50 sampled
# passengers for a regional, that regional's overall mix is used.
# usage: python brand_sql.py <out.sql>
import sys, datetime
out = sys.argv[1]; L = []
L.append("DROP TABLE IF EXISTS reg_route;")
L.append("CREATE TABLE reg_route (a TEXT NOT NULL, b TEXT NOT NULL, op TEXT NOT NULL, mk TEXT NOT NULL, n REAL, PRIMARY KEY (a, b, op, mk)) WITHOUT ROWID;")
L.append("INSERT INTO reg_route SELECT a, b, op, mk, sum(n) FROM leg_op_mkt_month GROUP BY a, b, op, mk;")
L.append("DROP TABLE IF EXISTS reg_route_t;")
L.append("CREATE TABLE reg_route_t (a TEXT NOT NULL, b TEXT NOT NULL, op TEXT NOT NULL, t REAL, PRIMARY KEY (a, b, op)) WITHOUT ROWID;")
L.append("INSERT INTO reg_route_t SELECT a, b, op, sum(n) FROM reg_route GROUP BY a, b, op;")
L.append("DROP TABLE IF EXISTS reg_op;")
L.append("CREATE TABLE reg_op (op TEXT NOT NULL, mk TEXT NOT NULL, n REAL, PRIMARY KEY (op, mk)) WITHOUT ROWID;")
L.append("INSERT INTO reg_op SELECT op, mk, sum(n) FROM reg_route GROUP BY op, mk HAVING sum(n) >= 0.03 * (SELECT sum(n) FROM reg_route r2 WHERE r2.op = reg_route.op);")
L.append("DROP TABLE IF EXISTS reg_op_t;")
L.append("CREATE TABLE reg_op_t (op TEXT PRIMARY KEY, t REAL) WITHOUT ROWID;")
L.append("INSERT INTO reg_op_t SELECT op, sum(n) FROM reg_op GROUP BY op;")
L.append("DELETE FROM lf_month WHERE (k >= 'y:' AND k < 'y;') OR (k >= 'b:' AND k < 'b;');")
def split(src, cols, keyexpr):
    # src: a subquery giving a, b, c plus the value columns
    vals = lambda w: ", ".join("x.%s * %s %s" % (v, w, v) for v in cols)
    return ("SELECT a, b, c%s, %s FROM %s x WHERE c NOT IN (SELECT op FROM reg_op_t) "
            "UNION ALL SELECT x.a, x.b, r.mk%s, %s FROM %s x JOIN reg_route_t t ON t.a = x.a AND t.b = x.b AND t.op = x.c AND t.t >= 50 JOIN reg_route r ON r.a = x.a AND r.b = x.b AND r.op = x.c "
            "UNION ALL SELECT x.a, x.b, o.mk%s, %s FROM %s x JOIN reg_op_t ot ON ot.op = x.c JOIN reg_op o ON o.op = x.c LEFT JOIN reg_route_t t ON t.a = x.a AND t.b = x.b AND t.op = x.c WHERE t.t IS NULL OR t.t < 50"
            ) % (keyexpr, ", ".join("%s * 1.0 %s" % (v, v) for v in cols), src, keyexpr.replace(", ", ", x."), vals("r.n / t.t"), src, keyexpr.replace(", ", ", x."), vals("o.n / ot.t"), src)
for y in range(2024, 2029):
    for m in range(1, 13):
        ym = "%04d%02d" % (y, m)
        src = "(SELECT substr(k, 3, 3) a, substr(k, 7, 3) b, substr(k, 11) c, ym, s, p, d FROM lf_month WHERE k >= 'x:' AND k < 'x;' AND ym = '%s')" % ym
        L.append("INSERT OR REPLACE INTO lf_month (k, ym, s, p, d) SELECT 'y:' || a || ':' || b || ':' || c, ym, CAST(round(sum(s)) AS INTEGER), CAST(round(sum(p)) AS INTEGER), CAST(round(sum(d)) AS INTEGER) FROM (%s) GROUP BY a, b, c, ym HAVING sum(s) >= 1;" % split(src, ["s", "p", "d"], ", ym"))
        L.append("INSERT OR REPLACE INTO lf_month (k, ym, s, p, d) SELECT 'b:' || substr(k, 11), ym, sum(s), sum(p), sum(d) FROM lf_month WHERE k >= 'y:' AND k < 'y;' AND ym = '%s' GROUP BY substr(k, 11);" % ym)
L.append("DELETE FROM route_aircraft_b;")
L.append("INSERT INTO route_aircraft_b (a, b, c, t, s, d) SELECT a, b, c, t, CAST(round(sum(s)) AS INTEGER), CAST(round(sum(d)) AS INTEGER) FROM (%s) GROUP BY a, b, c, t HAVING sum(s) >= 500;" % split("(SELECT a, b, c, t, s, d FROM route_aircraft)", ["s", "d"], ", t"))
L.append("INSERT INTO settings (k, v) VALUES ('brand_built', '%s') ON CONFLICT(k) DO UPDATE SET v = excluded.v;" % datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
open(out, "w").write("\n".join(L) + "\n"); print(len(L), "statements")
