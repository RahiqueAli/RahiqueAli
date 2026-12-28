"""Refresh the public data in the neon README without replacing its artwork."""
from collections import Counter
from copy import deepcopy
from datetime import date, datetime, timedelta
from hashlib import sha256
from pathlib import Path
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

import flight
import contribution_snake
from generate_activity import github, write_activity


ASSETS = Path("assets/neon")
RAW = "https://raw.githubusercontent.com/RahiqueAli/RahiqueAli/"
SVG = "{http://www.w3.org/2000/svg}"
ET.register_namespace("", SVG[1:-1])
ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")

QUERY = """
query Profile($login: String!, $cursor: String, $start: DateTime!, $end: DateTime!) {
  user(login: $login) {
    login
    followers { totalCount }
    contributionsCollection(from: $start, to: $end) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalRepositoriesWithContributedCommits
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount weekday contributionLevel } }
      }
    }
    repositories(first: 50, after: $cursor, ownerAffiliations: [OWNER], privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        name isFork stargazerCount pushedAt
        languages(first: 100, orderBy: {field: SIZE, direction: DESC}) {
          totalSize
          edges { size node { name } }
        }
      }
    }
  }
}
"""


def calendar_window(today):
    # GitHub groups commits by the date in their author timestamp. Give
    # GraphQL the whole local calendar day, even before midnight UTC.
    return {"start": f"{today - timedelta(days=364)}T00:00:00Z",
            "end": f"{today}T23:59:59Z"}


def fetch(login):
    tz = os.getenv("PROFILE_TZ")
    today = datetime.now(ZoneInfo(tz) if tz else None).date()
    window = calendar_window(today)
    profile = github(QUERY, login=login, cursor=None, **window)
    # The profile grid starts on Sunday, up to six days before a rolling
    # 365-day window. Complete that column without shifting any weekdays.
    calendar = profile["contributionsCollection"]["contributionCalendar"]
    first_week = calendar["weeks"][0]["contributionDays"]
    first = date.fromisoformat(first_week[0]["date"])
    offset = first_week[0]["weekday"]
    if offset:
        sunday = first - timedelta(days=offset)
        prior = github("""
          query($login: String!, $start: DateTime!, $end: DateTime!) {
            user(login: $login) {
              contributionsCollection(from: $start, to: $end) {
                contributionCalendar {
                  weeks { contributionDays { date contributionCount weekday contributionLevel } }
                }
              }
            }
          }
        """, login=login, start=f"{sunday}T00:00:00Z", end=f"{first}T00:00:00Z")
        previous = [d for w in prior["contributionsCollection"]["contributionCalendar"]["weeks"]
                    for d in w["contributionDays"] if sunday.isoformat() <= d["date"] < first.isoformat()]
        first_week[:0] = previous
        calendar["totalContributions"] += sum(d["contributionCount"] for d in previous)
    repos = profile["repositories"]
    page = repos
    while page["pageInfo"]["hasNextPage"]:
        page = github(QUERY, login=login, cursor=page["pageInfo"]["endCursor"], **window)["repositories"]
        repos["nodes"].extend(page["nodes"])
    return profile


def streaks(days):
    run = longest = 0
    for day in days:
        run = run + 1 if day["contributionCount"] else 0
        longest = max(longest, run)
    return run, longest


def read_card(name):
    return ET.parse(ASSETS / (name + ".svg")).getroot()


def field(root, key):
    node = root.find(f".//*[@id='{key}']")
    if node is None:
        raise ValueError(f"Missing SVG field {key}")
    return node


def encode(root):
    ET.indent(root)
    return ET.tostring(root, encoding="unicode", short_empty_elements=True)


def timeline(card, totals, first, last):
    peak = max(1, max(totals))
    points = [(736 * i / max(1, len(totals) - 1), 102 - n * 92 / peak)
              for i, n in enumerate(totals)]
    path = "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in points)
    graph = field(card, "weekly")
    graph.set("aria-label", f"Weekly contributions from {first} to {last}, {sum(totals)} total")
    field(graph, "area").set("d", path + " L736 102 H0 Z")
    field(graph, "curve").set("d", path)
    markers = field(graph, "markers")
    markers[:] = []
    markers.text = None
    for (x, y), count in zip(points, totals):
        if count:
            ET.SubElement(markers, SVG + "circle", cx=f"{x:.1f}", cy=f"{y:.1f}", r="4")
    style = card.find(SVG + "style")
    style.text = re.sub(r'offset-path:path\("[^"]+"\)', f'offset-path:path("{path}")', style.text)
    for key, day in (("first-day", first), ("last-day", last)):
        field(card, key).text = date.fromisoformat(day).strftime("%b %d, %Y")


def city(card, totals):
    # Keep the sign and the language billboards clear even during busy weeks.
    skyline = field(card, "weeks")
    skyline[:] = []
    skyline.text = None
    step = 738 / len(totals)
    peak = max(1, max(totals))
    for i, count in enumerate(totals):
        x = 11 + i * step
        height = 18 + round((132 if x > 700 else 77) * count / peak)
        color = ("#ff6db1", "#29d0ed", "#bc69ff")[i % 3]
        block = ET.SubElement(skyline, SVG + "g", transform=f"translate({x:.1f} 333)")
        tower = ET.SubElement(block, SVG + "g", {"class": "tower", "style": f"animation-delay:{i*.023:.2f}s"})
        ET.SubElement(tower, SVG + "rect", {
            "y": str(-height), "width": f"{step-.7:.1f}", "height": str(height),
            "fill": "#100823", "stroke": color, "stroke-opacity": ".45"})
        for j in range(6, height - 3, 9):
            if count or (i + j) % 3:
                ET.SubElement(tower, SVG + "rect", {
                    "class": "window", "x": str(3 + ((i+j) % 2)*5), "y": str(j-height),
                    "width": "2.5", "height": "3", "fill": color,
                    "style": f"animation-delay:-{(i+j)%8}s"})
    field(card, "sky-count").text = f"{len(totals)} weeks · {sum(totals)} contributions"


def calendar_grid(card, weeks):
    """Draw every date returned by GitHub, omitting future days in the last week."""
    level = flight.calendar_level(weeks)
    palette = ("#38214f", "#8554dc", "#b558ec", "#ed57bd", "#ffafd7")
    grid = field(card, "days")
    grid[:] = []
    grid.text = None
    grid.set("aria-label", f"GitHub contributions from {level['start']} to {level['through']}")
    step = 664 / len(weeks)
    size = round(step - 2, 2)
    def label(x, y, text):
        flight.element(grid, "text", x=x, y=y, fill="#e7cdfa",
                       **{"font-family": "monospace", "font-size": 12}).text = text

    months = level["months"]
    for i, month in enumerate(months):
        if i + 1 < len(months) and months[i + 1]["col"] - month["col"] < 2:
            continue
        label(min(710, round(65 + month["col"] * step, 2)), 90, month["label"])
    for row, name in ((1, "Mon"), (3, "Wed"), (5, "Fri")):
        label(30, 108 + row * 14, name)

    for col, week in enumerate(weeks):
        for day in week["contributionDays"]:
            row, count = day["weekday"], day["contributionCount"]
            shade = flight.LEVELS.index(day["contributionLevel"])
            cell = flight.element(grid, "rect", x=round(65 + col * step, 2),
                                  y=98 + row * 14, width=size, height=size, rx=2.5,
                                  fill=palette[shade])
            if count:
                cell.set("class", "lit")
                cell.set("style", f"animation-delay:-{(col + row) % 4}s")
            else:
                cell.set("class", "rm-tile")
                cell.set("style", f"animation-delay:{col*.092+abs(row-3)*.085-2:.2f}s")
            suffix = "" if count == 1 else "s"
            flight.element(cell, "title").text = f"{day['date']} · {count} contribution{suffix}"

    label(572, 256, "Less")
    for index, color in enumerate(palette):
        flight.element(grid, "rect", x=610+index*15, y=245, width=11, height=11,
                       rx=2, fill=color)
    label(693, 256, "More")


def language_cards(sky, board, repositories, changes):
    projects = project_cards()
    usage = Counter()
    total = 0
    for repo in repositories:
        if repo["isFork"]:
            continue
        langs = repo["languages"]
        sizes = {edge["node"]["name"]: edge["size"] for edge in langs["edges"]}
        usage.update(sizes)
        total += langs["totalSize"]
        name = repo["name"]
        if sizes and name in projects and (ASSETS / (name + ".svg")).is_file():
            # The project badges describe one named language each.
            text = (ASSETS / (name + ".svg")).read_text(encoding="utf8")
            def percent(match):
                language = match[1]
                return f">{language} {sizes.get(language, 0)/langs['totalSize']:.0%}</text>"
            changes[name] = re.sub(r">(\w+) \d+%</text>", percent, text)

    top = usage.most_common(5)
    colors = {"Dart": "#00bcb2", "JavaScript": "#f7e358", "Python": "#478bc8",
              "TypeScript": "#4886eb", "CSS": "#ba9bda"}
    for i in range(5):
        name, size = top[i] if i < len(top) else ("", 0)
        percent = f"{size/max(1, total):.0%}" if name else ""
        color = colors.get(name, ("#f980c4", "#96dfed", "#ad97fe")[i%3])
        width = 454 * size / max(1, top[0][1] if top else 0)
        field(board, f"lang{i}").text = name[:15]
        field(board, f"percent{i}").text = percent
        field(board, f"bar{i}").attrib.update(width=f"{width:.2f}", fill=color)
        field(board, f"dot{i}").set("style", f"--run:{max(0,width-10):.2f}px;animation-delay:{i*.44:.2f}s;opacity:0")
        for card in ([board, sky] if i < 3 else [board]):
            icon = field(card, f"icon{i}")
            icon[:] = []
            icon.text = None
            if name in colors:
                icon.extend(deepcopy(list(field(board, "logo-" + name))))
            elif name:
                ET.SubElement(icon, SVG+"circle", cx="12", cy="12", r="9", fill=color)
        if i < 3:
            sign = field(sky, f"sign{i}")
            sign.set("stroke", color)
            sign.set("style", f"filter:drop-shadow(0 0 4px {color})")
            label = field(sky, f"label{i}")
            label.text = f"{name[:12]} {percent}".strip()
            label.set("font-size", str(min(13, int((int(sign.get("width"))-43)*1.6/max(1,len(label.text))))))


def project_cards():
    text = Path("README.md").read_text(encoding="utf8")
    return set(re.findall(r'<a href="https://github.com/[\w-]+/([\w.-]+)"><img ', text))


def push_card_row(index, name, stamp, last, row_count=5):
    # Separate, flush SVG slices let every repository keep its own README link.
    panel_height = 72 + 48 * row_count + 17 - 6
    y = 0 if index == 0 else 72 + index * 48
    height = 48 + (72 if not index else 0) + (17 if last else 0)
    center = 96 if not index else y + 24
    header = """
    <text x="32" y="46" fill="#f5f3ff" font-family="Georgia,serif" font-size="30">Latest <tspan fill="#d8b4fe" font-style="italic">public pushes</tspan></text>
    <g fill="none" stroke="#a78bfa" stroke-width="2" stroke-linecap="round">
      <path d="M605 34h29l8-10 9 21 11-29 10 18h42"/>
      <circle cx="720" cy="34" r="5" fill="#c4b5fd"/>
    </g>
    <path d="M32 63H728" stroke="#8764a2" opacity=".65"/>
    <path d="M45 3H151" stroke="#c4b5fd" stroke-width="1.8"/>
    """ if not index else ""
    divider = "" if last else '<path d="M72 47.5H728" stroke="#aa83d6" opacity=".16"/>'
    color = "#c4b5fd" if not index else "#a78bfa"
    start, end = (0 if not index else -24), (0 if last else 24)
    display = name if len(name) <= 31 else name[:30] + "…"
    badge = """<rect x="336" y="12" width="74" height="24" rx="12" fill="#2e1065" stroke="#7c3aed"/>
        <text x="373" y="28" text-anchor="middle" font-family="monospace" font-size="12" fill="#ddd6fe">LATEST</text>""" if not index and len(name) <= 22 else ""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="760" height="{height}" viewBox="0 {y} 760 {height}" role="img">
  <title>{name} · {stamp}</title>
  <defs>
    <linearGradient id="night" x2="1" y2="1">
      <stop stop-color="#130A24"/><stop offset="1" stop-color="#0C0618"/>
    </linearGradient>
    <radialGradient id="glow" cx=".82" cy=".3" r=".58">
      <stop stop-color="#6D28D9" stop-opacity=".7"/><stop offset="1" stop-color="#2E1065" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="violetWash" cx=".29" cy=".76" r=".65">
      <stop stop-color="#6D28D9" stop-opacity=".47"/><stop offset="1" stop-color="#2E1065" stop-opacity="0"/>
    </radialGradient>
    <style>
      .duskEast{{opacity:.85}}.duskWest{{opacity:.25}}
      @media (prefers-reduced-motion:no-preference){{
        .duskEast,.duskWest{{animation:violetDrift 6s ease-in-out infinite alternate}}
        .duskWest{{animation-direction:alternate-reverse}}
        @keyframes violetDrift{{from{{opacity:.14}}to{{opacity:1}}}}
      }}
    </style>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="#a78bfa" opacity=".06"/></pattern>
  </defs>
  <g>
    <rect x="3" y="3" width="754" height="{panel_height}" rx="15" fill="url(#night)"/>
    <rect class="duskEast" x="3" y="3" width="754" height="{panel_height}" rx="15" fill="url(#glow)"/>
    <rect class="duskWest" x="3" y="3" width="754" height="{panel_height}" rx="15" fill="url(#violetWash)"/>
    <rect x="3" y="3" width="754" height="{panel_height}" rx="15" fill="url(#grid)"/>
    <rect x="3" y="3" width="754" height="{panel_height}" rx="15" fill="none" stroke="#6945a1"/>
    {header}
    <g transform="translate(0 {center})">
      <path d="M45 {start}V{end}" stroke="#9263cb" stroke-width="2"/>
      <circle cx="45" r="7" stroke="{color}" stroke-width="1.6" fill="#211137"/>
      <circle cx="45" r="3" fill="{color}" style="filter:drop-shadow(0 0 3px {color})"/>
      <text x="72" y="6" font-family="monospace" font-size="17" fill="#fff5ff">{display}</text>
      <text x="679" y="5" text-anchor="end" font-family="monospace" font-size="15" fill="#e1c8ff">{stamp}</text>
      <path d="M710 7l14-14m-13 0h13V6" fill="none" stroke="{color}" stroke-width="2"/>
      <g transform="translate(0 -24)">{badge}{divider}</g>
    </g>
  </g>
</svg>"""


def recent_pushes(user):
    # Exclude the profile itself, since the refresh bot regularly pushes there.
    repos = [r for r in user["repositories"]["nodes"]
             if r["name"].lower() != user["login"].lower() and r.get("pushedAt")]
    repos.sort(key=lambda r: (r["pushedAt"], r["name"]), reverse=True)
    previous = Path("README.md").read_text(encoding="utf8")
    rows = []
    for i, repo in enumerate(repos[:5]):
        name = repo["name"]
        if not re.fullmatch(r"[\w.-]+", name):
            raise ValueError("Unexpected repository name")
        ts = datetime.fromisoformat(repo["pushedAt"].replace("Z", "+00:00"))
        stamp = ts.strftime("%d %b %Y, %H:%M UTC")
        last = i == min(len(repos), 5) - 1
        svg = push_card_row(i, name, stamp, last, min(len(repos), 5))
        ET.fromstring(svg)
        key = f"push-{i}"
        path = ASSETS / (key + ".svg")
        path.write_text(svg, encoding="utf8")
        version = sha256(svg.encode()).hexdigest()[:12]
        suffix = f"/{path.as_posix()}?v={version}"
        pinned = re.search(re.escape(RAW) + r"[0-9a-f]{40}" + re.escape(suffix), previous)
        src = pinned[0] if pinned else RAW + "main" + suffix
        align = "" if last else ' align="left"'
        link = f"https://github.com/{user['login']}/{name}"
        rows.append(f'<a title="Open {name}" href="{link}"><img{align} width="100%" '
                    f'src="{src}" alt="{name} · {stamp}"></a>')
    return '<p align="center">\n  ' + "".join(rows) + '\n</p>' if rows else ""


def render(user):
    collection = user["contributionsCollection"]
    calendar = collection["contributionCalendar"]
    weeks = calendar["weeks"]
    days = [d for w in weeks for d in w["contributionDays"]]
    totals = [sum(d["contributionCount"] for d in w["contributionDays"]) for w in weeks]
    count = calendar["totalContributions"]
    if not days or sum(totals) != count:
        raise ValueError("Inconsistent contribution calendar")
    first, last = days[0]["date"], days[-1]["date"]
    current, longest = streaks(days)
    repos = user["repositories"]
    followers = user["followers"]["totalCount"]
    values = {
        "stars": sum(r["stargazerCount"] for r in repos["nodes"]),
        "contributions": count, "repos": repos["totalCount"], "followers": followers,
        "commits": collection["totalCommitContributions"],
        "prs": collection["totalPullRequestContributions"],
        "issues": collection["totalIssueContributions"],
        "contributed": collection["totalRepositoriesWithContributedCommits"],
        "weekly-total": f"{count} total",
    }
    sky, board, night, stats = map(read_card, ("skyline", "billboards", "nightlife", "profile-signal"))
    for key, value in values.items():
        field(stats, key).text = str(value)
    field(stats, "weekly-total").attrib.update(x="728", **{"text-anchor": "end"})
    stats.find(SVG+"title").text = f"GitHub statistics · {last}"
    timeline(stats, totals, first, last)
    city(sky, totals)
    calendar_grid(night, weeks)
    for key, n in (("current", current), ("longest", longest)):
        field(night, key).text = f"{n} day" + ("" if n == 1 else "s")
    field(night, "night-total").text = str(count)
    about = (ASSETS / "about.svg").read_text(encoding="utf8")
    changes = {"about": re.sub(r"\d+ followers?", f"{followers} follower" + ("" if followers==1 else "s"), about)}
    language_cards(sky, board, repos["nodes"], changes)
    changes.update({"skyline": encode(sky), "profile-signal": encode(stats),
                    "nightlife": encode(night), "billboards": encode(board)})
    snake = read_card("snake")
    contribution_snake.draw(field(snake, "ra-snake"), weeks, count)
    changes["snake"] = encode(snake)
    level = flight.calendar_level(weeks)
    preview = read_card("signal-flight")
    flight.animate(preview, level)
    changes["signal-flight"] = encode(preview)
    # Fail the refresh before publishing a mismatched or incomplete level.
    by_date = {t["date"]: t["count"] for t in level["targets"]}
    if len(by_date) != len(level["targets"]) or by_date != {d["date"]: d["contributionCount"] for d in days if d["contributionCount"]}:
        raise ValueError("Signal Flight does not match the contribution calendar")
    flight.DATA.write_text(json.dumps(level, indent=2) + "\n", encoding="utf8")
    for svg in changes.values():
        ET.fromstring(svg)
    print(f"{user['login']}: {count} contributions, {first} through {last}")
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf8") as summary:
            print(f"### {user['login']} · {first} through {last}\n", file=summary)
            print(f"{count} contributions · {values['commits']} commits · {values['repos']} public "
                  f"repositories · {len(by_date)} Signal Flight targets", file=summary)
    return changes


def update_files(changes):
    for key, svg in changes.items():
        path = ASSETS / (key + ".svg")
        if path.read_text(encoding="utf8") != svg:
            path.write_text(svg, encoding="utf8")


def update_pushes(user):
    path = Path("README.md")
    text = path.read_text(encoding="utf8")
    section = "<!-- pushes:start -->\n" + recent_pushes(user) + "\n<!-- pushes:end -->"
    text = re.sub(r'(?s)<!-- pushes:start -->.*?<!-- pushes:end -->', section, text)
    path.write_text(text, encoding="utf8")


def pin_images(commit):
    """Use immutable image paths. GitHub can cache /main/ across query strings."""
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("Expected the full commit ID of the generated cards")

    def pin(match):
        ref, path, previous = match.groups()
        svg = Path(path).read_text(encoding="utf8")
        version = sha256(svg.encode()).hexdigest()[:12]
        # Keep existing pins for unchanged cards so a refresh is idempotent.
        if ref != "main" and previous == version:
            return match[0]
        return f'src="{RAW}{commit}/{path}?v={version}"'

    readme = Path("README.md")
    pattern = rf'src="{re.escape(RAW)}(main|[0-9a-f]{{40}})/(assets/neon/[\w-]+\.svg)\?v=([0-9a-f]+)"'
    text, matches = re.subn(pattern, pin, readme.read_text(encoding="utf8"))
    if not matches:
        raise ValueError("No generated cards found in README.md")
    # A bookmark must keep following the live profile after the next push.
    game = "https://rahiqueali.github.io/RahiqueAli/"
    text = re.sub(re.escape(game) + r'(?:\?calendar=[0-9a-f]+)?"', f'{game}"', text)
    readme.write_text(text, encoding="utf8")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--pin":
        pin_images(sys.argv[2])
        sys.exit(0)
    profile = fetch(os.environ["GITHUB_USER"])
    write_activity(profile["contributionsCollection"]["contributionCalendar"])
    update_files(render(profile))
    contribution_snake.export(field(read_card("snake"), "ra-snake"))
    update_pushes(profile)
