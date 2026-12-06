"""Growth-first ordering for public trend leads. This module never authorizes reuse."""

def _number(value):
    if value is None or value == "":
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if result == result and abs(result) != float("inf") else None


def growth_evidence(candidate):
    """Return (tier, rate, acceleration). Positive measured rate beats proxies."""
    item = candidate or {}
    measured = _number(item.get("observed_views_per_hour"))
    proxy = _number(item.get("views_per_hour_proxy"))
    acceleration = _number(item.get("observed_views_acceleration_per_hour2"))
    if measured is not None:
        # A measured flat/declining counter is not replaced by a flattering
        # views-per-age proxy. It remains below candidates with no rate evidence.
        if measured > 0:
            return 3, measured, acceleration if acceleration is not None else -1e30
        return 0, measured, acceleration if acceleration is not None else -1e30
    if proxy is not None and proxy > 0:
        return 2, proxy, -1e30
    return 1, -1.0, -1e30


def candidate_sort_key(candidate):
    """Growth evidence leads; editorial and format attributes are fallbacks."""
    item = candidate or {}
    tier, rate, acceleration = growth_evidence(item)
    age = _number(item.get("age_hours"))
    freshness = 2 if age is not None and age <= 48 else 1 if age is not None and age <= 168 else 0
    vertical = 2 if item.get("vertical_fit") == "shorts_vertical_candidate" else 1
    format_priority = {
        "persian_priority": 2,
        "language_neutral_candidate": 1,
        "language_check_required": 0,
        "language_unknown_review": 0,
    }.get(item.get("format_fit"), 0)
    local = _number(item.get("content_locality_score")) or 0
    language = item.get("language_priority")
    persian = 3 if language == "persian" else 2 if language == "mixed / language check required" else 1 if item.get("format_fit") == "language_neutral_candidate" else 0
    title = str(item.get("title") or "")
    topic = 1 if any(word in title.lower() for word in (
        "دوربین مخفی", "پرنک", "لحظه", "بامزه", "حیوان", "گربه", "سگ",
        "ترس", "غافلگیر", "چالش", "خنده", "funny", "fail", "caught",
        "unexpected", "animal", "cat", "dog", "trust my eyes"
    )) else 0
    views = _number(item.get("views"))
    return (
        tier, rate, acceleration, freshness, vertical, format_priority,
        local, persian, topic, views if views is not None else -1
    )
