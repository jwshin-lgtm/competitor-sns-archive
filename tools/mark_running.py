"""게재 중인 광고를 주차(수~화)별 활동으로 기록한다. 항목의 weeks:"수요일날짜,..." 필드를 갱신한다.
사용: python tools/mark_running.py <running.json>
running.json = [{"url": <사이트에 있는 항목 url>, "ads": [{"first_seen": ISO, "last_seen": ISO}, ...]}, ...]
  (ads 대신 항목에 first_seen/last_seen 을 바로 적어도 된다. {"running": [...]} 형태도 받는다.)
 - first_seen ~ last_seen 이 걸친 모든 주를 weeks 에 합친다(기존 값은 유지).
 - 끝에 index.html을 재생성한다. git 커밋/푸시는 하지 않는다."""
import datetime as dt
import json
import re
import sys

import sitelib as L

KST = dt.timezone(dt.timedelta(hours=9))


def kst_date(v):
    if len(v) == 10:
        return dt.date.fromisoformat(v)
    return dt.datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone(KST).date()


def week_start(d):
    return d - dt.timedelta(days=(d.weekday() - 2) % 7)  # 수요일 시작


def weeks_between(first, last):
    w, end, out = week_start(first), week_start(last), set()
    while w <= end:
        out.add(w.isoformat())
        w += dt.timedelta(days=7)
    return out


data = json.load(open(sys.argv[1], encoding="utf-8"))
if isinstance(data, dict):
    data = data.get("running", [])
want = {}
for e in data:
    for ad in e.get("ads") or [e]:
        want.setdefault(e["url"], set()).update(weeks_between(kst_date(ad["first_seen"]), kst_date(ad["last_seen"])))

s = L.read(L.SITE)
done = set()
for st, en, d in reversed(L.blocks(s)):
    if d["url"] not in want:
        continue
    blk = s[st:en]
    m = re.search(r'weeks:"([^"]*)"', blk)
    if m:
        all_weeks = want[d["url"]] | {x for x in m.group(1).split(",") if x}
        blk = blk[:m.start()] + 'weeks:"%s"' % ",".join(sorted(all_weeks)) + blk[m.end():]
    else:
        blk, n = re.subn(r'(status:"[^"]*",)', lambda mm: mm.group(1) + ' weeks:"%s",' % ",".join(sorted(want[d["url"]])), blk, count=1)
        assert n == 1, "status 필드를 찾지 못함: " + d["url"]
    s = s[:st] + blk + s[en:]
    done.add(d["url"])
L.write(L.SITE, s)
L.regenerate_index()
print("게재 주차 기록 %d건" % len(done))
for u in sorted(set(want) - done):
    print("  - 사이트에 없음:", u)
