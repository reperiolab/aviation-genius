# Downloads one year of a T-100 table from the DOT TranStats download form.
# usage: python get_t100.py <table code> <year> <out.zip>
#   GEE = T-100 Domestic Segment (all carriers), FJE = T-100 International Segment (all carriers)
import sys, re, urllib.request, urllib.parse, http.cookiejar, html
code, year, out = sys.argv[1], sys.argv[2], sys.argv[3]
URL = "https://www.transtats.bts.gov/DL_SelectFields.aspx?gnoyr_VQ=%s&QO_fu146_anzr=Nv4%%20Pn44vr45" % code
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
op.addheaders = [("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36")]
page = op.open(URL, timeout=120).read().decode("utf8", "replace")
print(re.search(r'id="lblHeader">([^<]*)', page).group(1).replace("&nbsp;", " "), "|", re.search(r"Latest Available Data: ([^<]*)", page).group(1), flush=True)
hid = {n: html.unescape(v) for n, v in re.findall(r'<input type="hidden" name="([^"]+)" id="[^"]+" value="([^"]*)"', page)}
boxes = set(re.findall(r'<input[^>]*type="checkbox"[^>]*name="([A-Z_0-9]+)"', page) + re.findall(r'<input[^>]*name="([A-Z_0-9]+)"[^>]*type="checkbox"', page))
data = dict(hid); data.update({b: "on" for b in boxes})
data.update({"cboGeography": "All", "cboYear": year, "cboPeriod": "All", "chkDownloadZip": "on", "btnDownload": "Download"})
req = urllib.request.Request(URL, urllib.parse.urlencode(data).encode(), {"Referer": URL, "Content-Type": "application/x-www-form-urlencoded"})
body = op.open(req, timeout=900).read()
print(year, len(body), "bytes", len(boxes), "fields", flush=True)
if body[:2] != b"PK": print(body[:300]); sys.exit(1)
open(out, "wb").write(body)
