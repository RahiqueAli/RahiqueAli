"""Draw weekly contribution totals from the repository owner's GitHub calendar."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen


def draw(weeks):
    totals = [sum(day["contributionCount"] for day in week["contributionDays"])
              for week in weeks]
    peak = max(1, max(totals))
    points = " ".join(
        f"{32 + 736 * i / max(1, len(totals) - 1):.1f},{152 - 92 * n / peak:.1f}"
        for i, n in enumerate(totals)
    )
    first = weeks[0]["contributionDays"][0]["date"]
    last = weeks[-1]["contributionDays"][-1]["date"]
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 184" role="img">
<title>Weekly contributions from {first} to {last}, {sum(totals)} total</title>
<rect width="800" height="184" rx="12" fill="#161b22"/>
<g fill="#e6edf3" font-family="sans-serif">
<text x="32" y="32" font-size="18">Weekly contributions</text>
<text x="768" y="32" text-anchor="end">{sum(totals)} total</text>
<text x="32" y="174">{first}</text><text x="768" y="174" text-anchor="end">{last}</text>
</g><path d="M32 152H768" stroke="#484f58"/>
<polyline points="{points}" fill="none" stroke="#3fb950" stroke-width="3"/>
</svg>"""


def github(query, **variables):
    payload = {"query": query, "variables": variables}
    request = Request("https://api.github.com/graphql", json.dumps(payload).encode(),
                      headers={"Authorization": "Bearer " + os.environ["GITHUB_TOKEN"],
                               "Content-Type": "application/json"})
    with urlopen(request, timeout=30) as response:
        result = json.load(response)
    if result.get("errors"):
        raise RuntimeError(result["errors"][0]["message"])
    return result["data"]["user"]


def write_activity(calendar):
    output = Path("dist/contribution-activity.svg")
    output.parent.mkdir(exist_ok=True)
    output.write_text(draw(calendar["weeks"]), encoding="utf-8")


if __name__ == "__main__":
    query = """query($login:String!){user(login:$login){contributionsCollection{
      contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}"""
    write_activity(github(query, login=os.environ["GITHUB_USER"])
                   ["contributionsCollection"]["contributionCalendar"])
