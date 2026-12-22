"""Animate the same contribution days used by the profile and Signal Flight."""
from pathlib import Path
import xml.etree.ElementTree as ET

SVG = "{http://www.w3.org/2000/svg}"


def draw(slot, weeks, total):
    # Cross each week once, visiting the nearest active end first.
    route = [(-1, 3)]
    eaten = {}
    for col, week in enumerate(weeks):
        rows = sorted(d["weekday"] for d in week["contributionDays"] if d["contributionCount"])
        row = route[-1][1]
        route.append((col, row))
        if not rows:
            continue
        if abs(rows[-1]-row) < abs(rows[0]-row):
            rows.reverse()
        for end in rows:
            while row != end:
                row += 1 if end > row else -1
                route.append((col, row))
        for i in range(len(route)-1, -1, -1):
            x, y = route[i]
            if x != col:
                break
            if y in rows:
                eaten[x, y] = i
    route.append((len(weeks), route[-1][1]))
    duration = max(10, len(route)*.13)
    slot[:] = []
    slot.set("viewBox", f"-16 -32 {16*(len(weeks)+2)} 192")
    slot.set("aria-label", f"Snake collecting {total} GitHub contributions")
    style = ET.SubElement(slot, SVG+"style")
    frames = "".join(f"{100*i/(len(route)-1):.3f}%{{transform:translate({16*x+2}px,{16*y+2}px)}}"
                     for i,(x,y) in enumerate(route))
    css = ["@keyframes collect{" + frames + "}",
           ".segment{opacity:0;animation:collect var(--time) linear infinite,fade var(--time) linear infinite}",
           "@keyframes fade{0%,100%{opacity:0}2%,98%{opacity:1}}",
           "@media(prefers-reduced-motion:reduce){*{animation:none!important}}"]
    counts = [d["contributionCount"] for w in weeks for d in w["contributionDays"]]
    peak = max(1, max(counts))
    for col, week in enumerate(weeks):
        for day in week["contributionDays"]:
            row, n = day["weekday"], day["contributionCount"]
            shade = (4*n + peak - 1)//peak
            cell = ET.SubElement(slot, SVG+"rect", x=str(col*16+2), y=str(row*16+2),
                                 width="12", height="12", rx="2", fill=f"var(--c{shade})")
            if n:
                step = eaten[col, row]
                at = 100*step/(len(route)-1)
                cell.set("style", f"animation:eat{step} {duration:.3f}s linear infinite")
                css.append(f"@keyframes eat{step}{{0%,{at-.05:.3f}%{{fill:var(--c{shade})}}"
                           f"{at:.3f}%,98%{{fill:var(--c0)}}}}")
    for i in reversed(range(6)):
        segment = ET.SubElement(slot, SVG+"rect", width="12", height="12", rx="4",
                                fill="var(--cs)" if i else "#ffb6df")
        segment.set("class", "segment")
        delay = i * duration/(len(route)-1)
        segment.set("style", f"--time:{duration:.3f}s;animation-delay:{delay:.4f}s")
    style.text = "\n".join(css)


def export(slot):
    for suffix, bg in (("", "#ebedf0"), ("-dark", "#161b22")):
        root = ET.Element(SVG+"svg", viewBox=slot.get("viewBox"))
        root.set("style", "--cs:#bb75ff;--c1:#7944bd;--c2:#a34df6;--c3:#db42ca;--c4:#ff69b5;--c0:"+bg)
        root.extend(slot)
        path = Path(f"dist/github-contribution-grid-snake{suffix}.svg")
        path.write_text(ET.tostring(root, encoding="unicode"), encoding="utf8")
