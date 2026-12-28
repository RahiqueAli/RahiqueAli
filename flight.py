"""Use the same week and weekday coordinates for the game and the README."""
from datetime import date, timedelta
import json
from pathlib import Path
import xml.etree.ElementTree as ET

SVG = "{http://www.w3.org/2000/svg}"
DATA = Path("signal-flight/calendar.json")
LEVELS = ("NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE")
COLORS = ("#35204c", "#137947", "#24a553", "#42d26c", "#74fa89")


def calendar_level(weeks):
    targets, months = [], []
    first = weeks[0]["contributionDays"][0]
    sunday = date.fromisoformat(first["date"]) - timedelta(days=first["weekday"])
    for col, week in enumerate(weeks):
        start = sunday + timedelta(weeks=col)
        if not col or start.day <= 7:
            months.append({"col": col, "label": start.strftime("%b")})
        # Shoot up a week from the bottom so preview shots never cross a lit cell.
        for day in reversed(week["contributionDays"]):
            row, count = day["weekday"], day["contributionCount"]
            if (start + timedelta(days=row)).isoformat() != day["date"]:
                raise ValueError("GitHub calendar coordinates do not match date")
            if count:
                shade = LEVELS.index(day["contributionLevel"])
                targets.append({"date": day["date"], "col": col, "row": row,
                                "count": count, "color": COLORS[shade]})
    last = weeks[-1]["contributionDays"][-1]
    return {"start": sunday.isoformat(), "through": last["date"], "columns": len(weeks),
            "lastRow": last["weekday"], "months": months, "targets": targets}


def element(parent, tag, **attrs):
    return ET.SubElement(parent, SVG + tag, {k: str(v) for k, v in attrs.items()})


def animate(card, level):
    # Absolute times keep the projectile, impact and ship aligned for any count.
    targets = level["targets"]
    total = sum(t["count"] for t in targets)
    card.find(SVG + "title").text = f"Signal Flight · {total} GitHub contributions"
    layer = card.find(".//*[@id='flight-board']")
    layer.clear()
    layer.set("id", "flight-board")
    element(layer, "desc").text = json.dumps(level, separators=(",", ":"))
    caption = f"{len(targets)} DAYS   ·   {total} CONTRIBUTIONS" if targets else "NO CONTRIBUTIONS YET"
    element(layer, "text", x=541, y=40, fill="#f1ccff",
            **{"text-anchor": "end", "font-family": "monospace", "font-size": 12}).text = caption
    def x_at(col):
        return round(68 + 652 * col / max(1, level["columns"]-1), 2)
    def y_at(row):
        return 112 + row*13
    labels = {"font-size": 11, "font-family": "monospace", "fill": "#e4cfed"}
    months = level["months"]
    # A partial month at the left edge can overlap the next label.
    if len(months) > 1 and x_at(months[1]["col"]) - x_at(months[0]["col"]) < 25:
        months = months[1:]
    for month in months:
        element(layer, "text", x=x_at(month["col"])-5, y=95, **labels).text = month["label"]
    for row, label in ((1, "Mon"), (3, "Wed"), (5, "Fri")):
        element(layer, "text", x=32, y=y_at(row)+4, **labels).text = label
    # Keep every calendar tile under its removable green contribution.
    for col in range(level["columns"]):
        for row in range(7):
            if col == level["columns"]-1 and row > level["lastRow"]:
                continue
            element(layer, "rect", x=x_at(col)-5, y=y_at(row)-5, width=10, height=10,
                    rx=2, fill="#40245c", opacity=".8")
    hits = []
    track = [(0, 380)]
    time = 1.1
    for target in targets:
        x, y = x_at(target["col"]), y_at(target["row"])
        time += .11 + abs(x - track[-1][1]) / 420
        track.append((time, x))
        impact = time + (249-y)/405
        hits.append((time, impact, x, y, target["color"]))
        time = impact + .18
        track.append((time, x))
    track.append((time + .9, 380))
    duration = time + 1.5
    def pct(t):
        return f"{100*t/duration:.4f}%"
    css = [
        f"#ra-ship{{transform:translateX(380px);animation:flight {duration:.3f}s ease-in-out infinite}}",
        "@keyframes flight{" + "".join(f"{pct(t)}{{transform:translateX({x}px)}}" for t,x in track) + "}",
        ".bolt,.burst{opacity:0}.box{filter:drop-shadow(0 0 4px currentColor)}",
        ".jet{transform-origin:0 8px;animation:jet .2s ease-in-out alternate infinite}",
        "@keyframes jet{to{transform:scaleY(.55)}}",
        ".rm-warp{animation:warp 2s linear infinite;opacity:0}",
        "@keyframes warp{25%{opacity:.65}85%,100%{opacity:0;transform:translateY(45px)}}",
    ]
    for i, (start, impact, x, y, color) in enumerate(hits):
        group = element(layer, "g", transform=f"translate({x} {y})")
        def effect(name):
            return {"class": name, "style": f"animation:{name}{i} {duration:.3f}s linear infinite"}
        box = element(group, "g", color=color, **effect("box"))
        element(box, "rect", x=-5, y=-5, width=10, height=10, rx=2, fill=color)
        element(group, "rect", x=-1.7, y=0, width=3.4, height=12, rx=1.7,
                fill="#fff", **effect("bolt"))
        burst = element(group, "g", **effect("burst"))
        element(burst, "circle", r=10, stroke="#fff", fill="none")
        for k in range(8):
            element(burst, "path", d="M-1 -12L1 -12L0 -18Z", transform=f"rotate({k*45})",
                    fill=color if k%2 else "#fff")
        css.extend([
            f"@keyframes bolt{i}{{0%,{pct(start)}{{opacity:0;transform:translateY({249-y}px)}}"
            f"{pct(start+.005)}{{opacity:1}}{pct(impact)}{{opacity:1;transform:translateY(0)}}"
            f"{pct(impact+.005)},100%{{opacity:0}}}}",
            f"@keyframes box{i}{{0%,{pct(impact-.005)}{{opacity:1}}{pct(impact)},100%{{opacity:0}}}}",
            f"@keyframes burst{i}{{0%,{pct(impact-.005)}{{opacity:0;transform:scale(.4)}}"
            f"{pct(impact)}{{opacity:1;transform:scale(.5)}}"
            f"{pct(impact+.28)},100%{{opacity:0;transform:scale(1.8)}}}}",
        ])
    css.append("@media(prefers-reduced-motion:reduce){*{animation:none!important}}")
    card.find(SVG+"style").text = "\n".join(css)
