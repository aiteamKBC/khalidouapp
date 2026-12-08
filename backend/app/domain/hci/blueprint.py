"""Joint category/difficulty feasibility using a bounded integral max-flow."""

from collections import deque
from app.domain.hci.content import item_identity

CATEGORIES = {"fundamentals": 15, "role": 20, "stack": 15, "scenarios": 10}
LEVELS = {
    "junior": {"easy": 10, "medium": 35, "hard": 15},
    "mid": {"easy": 6, "medium": 30, "hard": 24},
    "senior": {"easy": 4, "medium": 24, "hard": 32},
    "lead": {"easy": 3, "medium": 17, "hard": 40},
}


def choose_form(items: list[dict], level: str) -> list[str]:
    if level not in LEVELS or len(items) > 10000:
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
        if item["category"] not in CATEGORIES or item["difficulty"] not in LEVELS[level]:
            raise ValueError("Source category or difficulty is not approved.")
        groups.setdefault((item["category"], item["difficulty"]), []).append(item["original_id"])
    capacity = {}
    adjacency = {}

    def edge(a, b, amount):
        capacity[a, b], capacity[b, a] = amount, 0
        adjacency.setdefault(a, []).append(b)
        adjacency.setdefault(b, []).append(a)

    for category, amount in CATEGORIES.items():
        edge("source", category, amount)
        for difficulty in LEVELS[level]:
            edge(category, difficulty, len(groups.get((category, difficulty), [])))
    for difficulty, amount in LEVELS[level].items():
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
