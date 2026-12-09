"""Joint category/difficulty feasibility using a bounded integral max-flow."""

from collections import deque
from app.domain.hci.content import item_identity, technical_item_eligible

CATEGORIES = {"fundamentals": 15, "role": 20, "stack": 15, "scenarios": 10}
LEVELS = {
    "junior": {"easy": 10, "medium": 35, "hard": 15},
    "mid": {"easy": 6, "medium": 30, "hard": 24},
    "senior": {"easy": 4, "medium": 24, "hard": 32},
    "lead": {"easy": 3, "medium": 17, "hard": 40},
}


def has_complete_bank_form(items: list[dict], blueprints: list[dict]) -> bool:
    """At least one real audience slice must supply a complete reviewed form.

    A mixed bank may remain incomplete for other tracks/levels; allocation still
    checks the exact selected employee, department and frozen blueprint.
    """
    groups, checked = {}, set()
    for item in items:
        if item.get("is_active", True):
            groups.setdefault((item.get("specialization"), item.get("stack")), []).append(item)
    for (track, stack), members in groups.items():
        if len(members) < 60:
            continue
        departments = {None} | {
            identity for item in members for identity in item.get("department_ids", [])
        }
        for department in departments:
            for level in LEVELS:
                candidates = [
                    item
                    for item in members
                    if technical_item_eligible(item, track, stack, level, department)
                ]
                if len(candidates) < 60:
                    continue
                for blueprint in blueprints:
                    if blueprint.get("active"):
                        signature = (
                            frozenset(item["original_id"] for item in candidates),
                            level,
                            blueprint["id"],
                        )
                        if signature in checked:
                            continue
                        if len(checked) >= 512:
                            raise ValueError(
                                "Publication coverage exceeded512 distinct form checks. Split the bank into narrower reviewed audience scopes and preview their coverage."
                            )
                        checked.add(signature)
                        try:
                            choose_form(candidates, level, blueprint)
                            return True
                        except ValueError:
                            pass
    return False


def choose_form(items: list[dict], level: str, blueprint: dict | None = None) -> list[str]:
    categories = blueprint["categories"] if blueprint else CATEGORIES
    levels = blueprint["levels"] if blueprint else LEVELS
    if (
        set(categories) != set(CATEGORIES)
        or sum(categories.values()) != 60
        or any(type(n) is not int or not 0 <= n <= 60 for n in categories.values())
        or level not in levels
        or set(levels[level]) != {"easy", "medium", "hard"}
        or sum(levels[level].values()) != 60
        or any(type(n) is not int or not 0 <= n <= 60 for n in levels[level].values())
        or len(items) > 10000
    ):
        raise ValueError("Choose an approved level and a bounded source bank.")
    ids = [item["original_id"] for item in items]
    if len(ids) != len(set(ids)):
        raise ValueError("A source bank must not contain duplicate original IDs.")
    groups = {}
    # Exact and normalized duplicate text cannot supply multiple form items.
    seen_text = set()
    for item in items:
        text = item_identity(item)
        if text in seen_text:
            continue
        seen_text.add(text)
        if item["category"] not in categories or item["difficulty"] not in levels[level]:
            raise ValueError("Source category or difficulty is not approved.")
        groups.setdefault((item["category"], item["difficulty"]), []).append(item["original_id"])
    capacity = {}
    adjacency = {}

    def edge(a, b, amount):
        capacity[a, b], capacity[b, a] = amount, 0
        adjacency.setdefault(a, []).append(b)
        adjacency.setdefault(b, []).append(a)

    for category, amount in categories.items():
        edge("source", category, amount)
        for difficulty in levels[level]:
            edge(category, difficulty, len(groups.get((category, difficulty), [])))
    for difficulty, amount in levels[level].items():
        edge(difficulty, "sink", amount)
    flow = 0
    while True:
        parents, queue = {"source": None}, deque(["source"])
        while queue and "sink" not in parents:
            a = queue.popleft()
            for b in adjacency[a]:
                if b not in parents and capacity[a, b] > 0:
                    parents[b] = a
                    queue.append(b)
        if "sink" not in parents:
            break
        b, amount = "sink", 60
        while parents[b] is not None:
            a = parents[b]
            amount = min(amount, capacity[a, b])
            b = a
        b = "sink"
        while parents[b] is not None:
            a = parents[b]
            capacity[a, b] -= amount
            capacity[b, a] += amount
            b = a
        flow += amount
    if flow != 60:
        raise ValueError(
            "The bank cannot jointly satisfy the 60-item category and difficulty blueprint."
        )
    return [
        key
        for (category, difficulty), values in groups.items()
        for key in values[: capacity[difficulty, category]]
    ]
