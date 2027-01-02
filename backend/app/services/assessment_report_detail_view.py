"""The detailed part of the monthly report as template values (spec 024, phase 8).

Two reports come from the same figures. The normal one may be passed on, so
``shareable`` first takes out every figure that could point to one person. The
one with names keeps them, and adds the people. No database access here.
"""

from app.domain.assessments import report_figures as rules
from app.domain.assessments.period_figures import COMPANY, NO_TEAM, SMALL_GROUP_BELOW

QUESTIONS_SHOWN = 3
TOPICS_SHOWN = 4
FOLLOW_UPS = 12
SIGNALS_SHOWN = 8
NAMES_SHOWN = 10
LOW_RATE = 0.5
TEAM_GAP = 1.0


# ---- what may be passed on ---------------------------------------------------------------


def _hide(cell: dict) -> dict:
    gone = dict.fromkeys(("mean", "previous_mean", "change", "matched_change"))
    return {**cell, **{key: None for key in gone if key in cell}, "hidden": True}


def _earlier_counts(data: dict) -> dict[tuple, int]:
    """(month, company or team, topic) -> answers, for every month of the trend."""
    found = {}
    for month in data["trend"]:
        for scope, cells in ((COMPANY, month["company"]), *month["teams"].items()):
            for key, cell in cells.items():
                found[(month["period"], scope, key)] = cell["count"]
    return found


def shareable(data: dict, detail: dict, actions: list[dict]) -> tuple[dict, dict, list[dict]]:
    """Copies without small groups, single scores or names."""
    counts = _earlier_counts(data)

    def small_then(period: str | None, scope: str, key: str) -> bool:
        return counts.get((period, scope, key), SMALL_GROUP_BELOW) < SMALL_GROUP_BELOW

    hidden: set[tuple[str, str]] = set()
    tests = []
    for test in detail["tests"]:
        topics = []
        for topic in test["topics"]:
            away = rules.hidden_groups({key: cell["count"] for key, cell in topic["teams"].items()})
            hidden |= {(team, topic["key"]) for team in away}
            row = {
                **topic,
                "stats": {**topic["stats"], "lowest": None, "highest": None},
                "teams": {
                    key: _hide(cell) if key in away else cell
                    for key, cell in topic["teams"].items()
                },
                # One or two flagged people: the difference would give their score away.
                "clean_mean": topic["clean_mean"] if test["flagged"] >= SMALL_GROUP_BELOW else None,
            }
            if topic["count"] < SMALL_GROUP_BELOW:
                hidden.add((COMPANY, topic["key"]))
                row = _hide({**row, "stats": dict.fromkeys(topic["stats"]), "clean_mean": None})
            topics.append(row)
        questions = [row for row in test["questions"] if row["count"] >= SMALL_GROUP_BELOW]
        tests.append({**test, "topics": topics, "questions": questions})
    # A test the detail did not print still follows the same rule.
    for key in {key for cells in data["by_team"].values() for key in cells}:
        teams = {
            team: cells[key]["count"] for team, cells in data["by_team"].items() if key in cells
        }
        hidden |= {(team, key) for team in rules.hidden_groups(teams)}
    hidden |= {
        (COMPANY, key) for key, cell in data["company"].items() if cell["count"] < SMALL_GROUP_BELOW
    }

    def company(key: str, cell: dict) -> dict:
        if (COMPANY, key) in hidden:
            return _hide(cell)
        cell = dict(cell)
        if small_then(data["compare"], COMPANY, key):
            cell["previous_mean"] = cell["change"] = None
        if cell["matched_count"] < SMALL_GROUP_BELOW:
            cell["matched_change"] = None
        return cell

    def move(row: dict) -> bool:
        place = (row["team_key"], row["key"])
        return place not in hidden and not small_then(data["compare"], *place)

    def action(row: dict) -> dict:
        progress = row["progress"]
        place = (row["team_id"] or COMPANY, f"{row['instrument_id']}:{row['dimension']}")
        if progress and (
            place in hidden
            or small_then(row["period"], *place)
            or small_then(progress["now_period"], *place)
        ):
            return {**row, "progress": None}
        return row

    safe = {
        **data,
        "company": {key: company(key, cell) for key, cell in data["company"].items()},
        "by_team": {
            team: {
                key: _hide(cell) if (team, key) in hidden else cell for key, cell in cells.items()
            }
            for team, cells in data["by_team"].items()
        },
        "movers": {
            side: [row for row in rows if move(row)] for side, rows in data["movers"].items()
        },
    }
    return safe, {**detail, "tests": tests, "named": None}, [action(row) for row in actions]


# ---- template values ---------------------------------------------------------------------


def _mean(value) -> str:
    return "" if value is None else f"{value:.1f}"


class _Words:
    """Names of tests, topics and teams in the report's language."""

    def __init__(self, detail: dict, arabic: dict, name):
        self.team = name
        self.arabic = arabic
        self.titles, self.topics = {}, {}
        for test in detail["tests"]:
            own = arabic.get(test["instrument_id"], {})
            self.titles[test["instrument_id"]] = own.get("title") or test["title"]
            for topic in test["topics"]:
                self.topics[topic["key"]] = self.topic(test["instrument_id"], topic["name"])

    def topic(self, instrument_id: str, name: str) -> str:
        return self.arabic.get(instrument_id, {}).get("topics", {}).get(name) or name

    def full(self, key: str) -> str:
        """ "Test: Topic", or one of them when a test has a topic of its own name."""
        title, topic = self.titles[key.split(":", 1)[0]], self.topics[key]
        return title if title.casefold() == topic.casefold() else f"{title}: {topic}"


def _standing(cell: dict, direction: str) -> float | None:
    if cell.get("mean") is None:
        return None
    good = rules.standing(cell["mean"], cell["scale_min"], cell["scale_max"], direction)
    return None if good is None else float(good)


def _ranked(detail: dict, team: str | None = None) -> list[dict]:
    """Topics with a good and a bad side, best first. A team's figures on enough answers only."""
    rows = []
    for test in detail["tests"]:
        for topic in test["topics"]:
            cell = topic if team is None else topic["teams"].get(team)
            if cell is None or (team is not None and cell["count"] < SMALL_GROUP_BELOW):
                continue
            good = _standing(cell, topic["direction"])
            if good is not None:
                rows.append(
                    {
                        "key": topic["key"],
                        "mean": cell["mean"],
                        "good": good,
                        "line": test["line"],
                        "low_good": topic["direction"] == rules.LOWER,
                        "company": topic.get("mean"),
                        "company_good": _standing(topic, topic["direction"]),
                    }
                )
    return sorted(rows, key=lambda row: (-row["good"], row["key"]))


def _ends(rows: list, size: int) -> tuple[list, list]:
    """The first and last rows, never the same one twice."""
    low = rows[-min(size, len(rows) // 2) :] if len(rows) > 1 else []
    return rows[: min(size, len(rows) - len(low))], low[::-1]


def _teams(detail: dict, words: _Words, labels: dict, order: list[str]) -> list[dict]:
    shown = []
    for key in order:
        ranked = _ranked(detail, key)
        if len(ranked) < 2:
            continue
        best, worst = ranked[0], ranked[-1]
        behind = [row for row in ranked if row["company_good"] is not None]
        gap = min(behind, key=lambda row: row["good"] - row["company_good"], default=None)
        text = labels["with_mean"]
        shown.append(
            {
                "name": words.team(key),
                "best": text.format(topic=words.full(best["key"]), mean=_mean(best["mean"])),
                "worst": text.format(topic=words.full(worst["key"]), mean=_mean(worst["mean"])),
                "gap": labels["versus"].format(
                    topic=words.full(gap["key"]),
                    mean=_mean(gap["mean"]),
                    company=_mean(gap["company"]),
                )
                if gap and gap["good"] < gap["company_good"]
                else "",
            }
        )
    return shown


def _questions(detail: dict, words: _Words, language: str) -> list[dict]:
    shown = []
    for test in detail["tests"]:
        rows = [
            {
                "text": (language == "ar" and row["prompt_ar"]) or row["prompt"],
                "topic": words.topic(test["instrument_id"], row["topic"]),
                "turned": row["turned"],
                "mean": _mean(row["mean"]),
                "count": row["count"],
            }
            for row in test["questions"]
        ]
        if not rows:
            continue
        few = len(rows) <= 2 * QUESTIONS_SHOWN
        shown.append(
            {
                "title": words.titles[test["instrument_id"]],
                "parts": [("questions_all", rows)]
                if few
                else [
                    ("questions_high", rows[:QUESTIONS_SHOWN]),
                    ("questions_low", rows[-QUESTIONS_SHOWN:][::-1]),
                ],
            }
        )
    return shown


def _method(detail: dict, words: _Words, labels: dict) -> list[dict]:
    rows = []
    for test in detail["tests"]:
        text = labels[f"d_{test['direction']}"]
        if not test["chosen"]:
            text = labels["d_default"].format(text=text)
        other = [
            f"{words.topics[topic['key']]} ({labels['d_' + topic['direction']]})"
            for topic in test["topics"]
            if topic["direction"] != test["direction"]
        ]
        if other:
            text = labels["d_mixed"].format(text=text, topics=labels["sep"].join(other))
        uses_line = any(topic["direction"] != rules.NEUTRAL for topic in test["topics"])
        rows.append(
            {
                "title": words.titles[test["instrument_id"]],
                "text": text,
                "line": f"{test['line']:.1f}" if uses_line else "",
            }
        )
    return rows


def _follow_ups(detail: dict, words: _Words, labels: dict) -> list[str]:
    """Fixed rules on the figures, the same for any set of questionnaires."""
    steps = []
    if detail["named"]:
        first = sum(row["priority"] == rules.FIRST for row in detail["named"]["attention"])
        if first:
            steps.append(labels["f_people"].format(n=first))
    if detail["quality"]["flagged"]:
        steps.append(labels["f_quality"].format(n=detail["quality"]["flagged"]))
    found = []
    for row in _ranked(detail):
        if row["good"] <= row["line"]:
            text = labels["f_company"].format(topic=words.full(row["key"]), mean=_mean(row["mean"]))
            found.append((row["good"] - row["line"], text))
    for team in detail["teams"]:
        for row in _ranked(detail, team):
            # A team stands out only when it is under the line and clearly behind the company.
            if row["good"] > row["line"] or row["company_good"] is None:
                continue
            if row["company_good"] - row["good"] < TEAM_GAP or team == NO_TEAM:
                continue
            text = labels["f_team"].format(
                topic=words.full(row["key"]),
                team=words.team(team),
                mean=_mean(row["mean"]),
                company=_mean(row["company"]),
            )
            found.append((row["good"] - row["line"], text))
    remind = [
        labels["f_remind"].format(
            team=labels["no_team_people"]
            if row["team_key"] == NO_TEAM
            else words.team(row["team_key"]),
            n=row["submitted"],
            total=row["assigned"],
        )
        for row in detail["participation"]["rows"]
        if row["team_key"] != COMPANY
        and row["assigned"]
        and row["submitted"] / row["assigned"] < LOW_RATE
    ]
    room = max(FOLLOW_UPS - len(steps) - len(remind), FOLLOW_UPS // 2)
    steps += [text for _score, text in sorted(found, key=lambda row: row[0])[:room]]
    return steps + remind


def _named(detail: dict, words: _Words, labels: dict) -> dict | None:
    named = detail["named"]
    if named is None:
        return None
    people, sep = named["people"], labels["sep"]

    def who(identity: str) -> dict:
        person = people[identity]
        about = [person["job_title"], words.team(person["team_key"])]
        return {"name": person["name"], "about": sep.join(part for part in about if part)}

    def titles(ids: list[str]) -> str:
        return sep.join(words.titles.get(one, "") for one in ids if words.titles.get(one))

    attention = {level: [] for level in (rules.FIRST, rules.SECOND, rules.LIGHT)}
    at_line: dict[str, list[tuple]] = {}
    for row in named["attention"]:
        signals = [
            {
                "text": labels["with_mean"].format(
                    topic=words.full(one["key"]), mean=_mean(one["score"])
                ),
                "strong": one["level"] == rules.STRONG,
            }
            for one in row["signals"]
        ]
        attention[row["priority"]].append(
            {
                **who(row["person"]),
                "signals": signals[:SIGNALS_SHOWN],
                "more": labels["more"].format(n=len(signals) - SIGNALS_SHOWN)
                if len(signals) > SIGNALS_SHOWN
                else "",
                "check_first": row["check_first"],
            }
        )
        for one in row["signals"]:
            at_line.setdefault(one["key"], []).append(
                (one["good"], people[row["person"]]["name"], _mean(one["score"]))
            )
    by_test = []
    for key in words.topics:
        found = sorted(at_line.get(key, []))
        if found:
            extra = len(found) - NAMES_SHOWN
            by_test.append(
                {
                    "topic": words.full(key),
                    "total": len(found),
                    "names": [
                        {"name": name, "score": score} for _good, name, score in found[:NAMES_SHOWN]
                    ],
                    "more": labels["more"].format(n=extra) if extra > 0 else "",
                }
            )
    lists: dict[str, list[dict]] = {state: [] for state in ("part", "none", "never", "done")}
    for identity, person in people.items():
        left = [one for one in person["left"] if one not in person["opened"]]
        lists[person["state"]].append(
            {
                **who(identity),
                "count": labels["answered_of"].format(n=person["answered"], total=person["given"]),
                "left": labels["left"].format(tests=titles(left))
                if left and person["state"] == "part"
                else "",
                "opened": labels["opened"].format(tests=titles(person["opened"]))
                if person["opened"]
                else "",
            }
        )
    return {
        "attention": [
            {"heading": labels[f"p_{level}"], "rows": rows}
            for level, rows in attention.items()
            if rows
        ],
        "by_test": by_test,
        "flagged": [
            {
                **who(row["person"]),
                "tests": [
                    {
                        "title": words.titles.get(one["instrument_id"], ""),
                        "why": sep.join(labels[f"flag_{flag}"] for flag in one["flags"]),
                    }
                    for one in row["tests"]
                ],
            }
            for row in named["flagged"]
        ],
        "lists": [(labels[f"list_{state}"], lists[state]) for state in lists],
    }


def as_insights(detail: dict, groups: tuple[str, ...]) -> dict:
    """These tests in the shape of the insights answer, for the shared team tables."""
    tests = [test for test in detail["tests"] if test["group"] in groups]
    by_team: dict[str, dict] = {key: {} for key in detail["teams"]}
    for test in tests:
        for topic in test["topics"]:
            for key, cell in topic["teams"].items():
                by_team.setdefault(key, {})[topic["key"]] = cell
    return {
        "tests": tests,
        "dimensions": [
            {**topic, "instrument_id": test["instrument_id"]}
            for test in tests
            for topic in test["topics"]
        ],
        "company": {topic["key"]: topic for test in tests for topic in test["topics"]},
        "teams": [{"key": key, "name": name} for key, name in detail["teams"].items()],
        "by_team": {key: cells for key, cells in by_team.items() if cells},
    }


def context(
    detail: dict, texts: dict, labels: dict, language: str, arabic: dict, name, order: list[str]
) -> dict:
    """``texts``: the AI readings per scope; ``name``: a team key to its shown name."""
    words = _Words(detail, arabic, name)
    strongest, weakest = _ends(_ranked(detail), TOPICS_SHOWN)

    def found(rows: list[dict]) -> list[dict]:
        return [
            {
                "topic": labels["low_good"].format(topic=words.full(row["key"]))
                if row["low_good"]
                else words.full(row["key"]),
                "mean": _mean(row["mean"]),
            }
            for row in rows
        ]

    tests = [
        {
            "title": words.titles[test["instrument_id"]],
            "group": labels[f"group_{test['group']}"],
            "rows": [
                {
                    "name": words.topics[topic["key"]],
                    "mean": _mean(topic["mean"]),
                    "hidden": topic.get("hidden", False),
                    "count": topic["count"],
                    **{key: _mean(topic["stats"][key]) for key in ("median", "lowest", "highest")},
                    "low": topic["stats"]["low"],
                    "high": topic["stats"]["high"],
                }
                for topic in test["topics"]
            ],
        }
        for test in detail["tests"]
    ]
    quality = detail["quality"]
    trust = [
        labels["q_flagged"].format(
            n=quality["flagged"],
            total=quality["answered"],
            people=quality["people"],
            fast=quality["too_fast"],
            same=quality["same_answer"],
        )
        if quality["flagged"]
        else labels["q_none"].format(total=quality["answered"])
    ]
    if quality["na"]:
        trust.append(labels["q_na"].format(n=quality["na"]))
    trust.append(labels["q_named"])
    if detail["wellbeing_withheld"]:
        trust.append(labels["q_wellbeing"])
    participation = detail["participation"]["rows"]
    return {
        "strongest": found(strongest),
        "weakest": found(weakest),
        "reading_text": texts.get(COMPANY),
        "team_texts": [
            {"name": name(key), **texts[key]} for key in order if key in texts and key != COMPANY
        ],
        "figures": tests,
        "team_reading": _teams(detail, words, labels, order),
        "questions": _questions(detail, words, language),
        "related": [
            {
                "one": words.full(":".join(row["one"])),
                "other": words.full(":".join(row["other"])),
                "way": labels["together" if row["value"] > 0 else "opposite"],
                "value": f"{abs(row['value']):.2f}",
                "people": row["people"],
            }
            for row in detail["related"]
        ],
        "related_note": labels["related_note"].format(n=rules.RELATED_PEOPLE),
        "trust": trust,
        "clean": [
            {
                "topic": words.full(topic["key"]),
                "all": _mean(topic["mean"]),
                "clean": _mean(topic["clean_mean"]),
            }
            for test in detail["tests"]
            for topic in test["topics"]
            if topic["clean_mean"] is not None and topic["clean_mean"] != topic["mean"]
        ],
        "follow_ups": _follow_ups(detail, words, labels),
        "method": _method(detail, words, labels),
        "method_note": labels["method_note"].format(gap=rules.STRONG_GAP),
        "people_rows": [
            {
                "name": name(row["team_key"]),
                "company": row["team_key"] == COMPANY,
                "people": row["done"] + row["part"] + row["none"] + row["never"],
                **{key: row[key] for key in ("done", "part", "none", "never")},
            }
            for row in participation
        ],
        "named": _named(detail, words, labels),
    }
