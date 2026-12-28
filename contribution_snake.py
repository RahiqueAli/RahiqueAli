"""Animate the same contribution days used by the profile and Signal Flight."""
from pathlib import Path
import xml.etree.ElementTree as ET

SVG = "{http://www.w3.org/2000/svg}"


def sweep(weeks):
    """Alternate full vertical passes, gliding straight across empty weeks."""
    row = 0
    yield -1, row
    for col, week in enumerate(weeks):
        yield col, row
        if any(day["contributionCount"] for day in week["contributionDays"]):
            for row in (range(1, 7) if row == 0 else range(5, -1, -1)):
                yield col, row
    yield len(weeks), row


def draw(slot, weeks, total):
    route = list(sweep(weeks))
    eaten = {point: i for i, point in enumerate(route)}
    # Leave time for the tail to exit before the next pass.
    segments = 6
    steps = len(route) + segments + 2
    duration = max(10, steps * .105)
    slot[:] = []
    slot.set("viewBox", f"-16 -32 {16*(len(weeks)+2)} 192")
    slot.set("aria-label", f"Snake collecting {total} GitHub contributions in alternating vertical passes")
    style = ET.SubElement(slot, SVG+"style")
    frames = "".join(f"{100*i/steps:.3f}%{{transform:translate({16*x+2}px,{16*y+2}px)}}"
                     for i,(x,y) in enumerate(route))
    frames += f"100%{{transform:translate({16*len(weeks)+2}px,{16*route[-1][1]+2}px)}}"
    end = len(route) - 1
    css = ["@keyframes collect{" + frames + "}",
           ".segment{opacity:0;animation:collect var(--time) linear infinite,fade var(--time) linear infinite}",
           f"@keyframes fade{{0%,{100*end/steps:.3f}%,100%{{opacity:0}}"
           f"{100/steps:.3f}%,{100*(end-1)/steps:.3f}%{{opacity:1}}}}",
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
                at = 100*step/steps
                cell.set("style", f"animation:eat{step} {duration:.3f}s linear infinite")
                css.append(f"@keyframes eat{step}{{0%,{at-.05:.3f}%{{fill:var(--c{shade})}}"
                           f"{at:.3f}%,{100*(steps-3)/steps:.3f}%{{fill:var(--c0)}}}}")
    for i in reversed(range(segments)):
        segment = ET.SubElement(slot, SVG+"rect", width="12", height="12", rx="4",
                                fill="var(--cs)" if i else "#ffb6df")
        segment.set("class", "segment")
        delay = i * duration/steps
        segment.set("style", f"--time:{duration:.3f}s;animation-delay:{delay:.4f}s")
    style.text = "\n".join(css)


def export(slot):
    for suffix, bg in (("", "#ebedf0"), ("-dark", "#161b22")):
        root = ET.Element(SVG+"svg", viewBox=slot.get("viewBox"))
        root.set("style", "--cs:#bb75ff;--c1:#7944bd;--c2:#a34df6;--c3:#db42ca;--c4:#ff69b5;--c0:"+bg)
        root.extend(slot)
        path = Path(f"dist/github-contribution-grid-snake{suffix}.svg")
        path.write_text(ET.tostring(root, encoding="unicode"), encoding="utf8")
