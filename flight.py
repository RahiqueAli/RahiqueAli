"""Build Signal Flight's playable waves and the matching first-wave preview."""
from datetime import date
import json
from pathlib import Path
import xml.etree.ElementTree as ET

SVG = "{http://www.w3.org/2000/svg}"
DATA = Path("signal-flight/calendar.json")
COLORS = ["#fc67c6", "#60edff", "#c18aff"]


def calendar_level(days):
    # Keep each active date in one lane. Carry any overflow into later waves.
    pending = [(d["date"], d["contributionCount"]) for d in reversed(days)
               if d["contributionCount"] > 0]
    waves = []
    while pending:
        current, pending = pending[:6], pending[6:]
        waves.append([{"date": day, "count": min(7, count)} for day, count in current])
        pending.extend((day, count - 7) for day, count in current if count > 7)
    return {"through": days[-1]["date"], "waves": waves}


def element(parent, tag, **attrs):
    return ET.SubElement(parent, SVG + tag, {k: str(v) for k, v in attrs.items()})


def animate(card, level):
    # Absolute times keep the projectile, impact and ship aligned for any count.
    waves = level["waves"]
    lanes = waves[0] if waves else []
    total = sum(lane["count"] for wave in waves for lane in wave)
    card.find(SVG + "title").text = f"Signal Flight · {total} GitHub contributions"
    layer = card.find(".//*[@id='flight-board']")
    layer.clear()
    layer.set("id", "flight-board")
    element(layer, "desc").text = json.dumps(level, separators=(",", ":"))
    caption = f"WAVE 1/{len(waves)}   ·   {total} CONTRIBUTIONS" if waves else "NO CONTRIBUTIONS YET"
    element(layer, "text", x=541, y=40, fill="#f1ccff",
            **{"text-anchor": "end", "font-family": "monospace", "font-size": 12}).text = caption
    points = [17] if len(lanes) == 1 else [
        round(2 + 30*i/(len(lanes)-1)) for i in range(len(lanes))]
    for col in range(35):
        for row in range(7):
            # Leave the site of a shattered tile completely empty.
            if col in points and row < lanes[points.index(col)]["count"]:
                continue
            element(layer, "rect", x=33+col*20, y=216-row*20, width=14, height=14,
                    rx=3, fill="#482767", opacity=".58")
    hits = []
    track = [(0, 380)]
    time = .35
    for i, (lane, col) in enumerate(zip(lanes, points)):
        x = 40 + 20*col
        color = COLORS[i % 3]
        label = date.fromisoformat(lane["date"]).strftime("%b %d")
        element(layer, "text", x=x, y=87, fill=color,
                **{"font-size": 12, "font-family": "monospace", "text-anchor": "middle"}).text = label
        time += .2 + abs(x - track[-1][1]) / 600
        track.append((time, x))
        for j in range(lane["count"]):
            y = 223 - j*20
            impact = time + .13 + j*.018
            hits.append((time, impact, x, y, color))
            time = impact + .11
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
        element(box, "rect", x=-8, y=-8, width=16, height=16, rx=3, fill=color)
        element(box, "rect", x=-5, y=-5, width=10, height=2, rx=1, fill="#fff", opacity=".55")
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
