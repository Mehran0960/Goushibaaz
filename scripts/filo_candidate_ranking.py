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
    """Return (tier, rate, acceleration): plays > views > shares > likes > engagement > proxy."""
    item = candidate or {}

    def measured_rate(observed_keys, generic_keys, kind_keys):
        for key in observed_keys:
            value = _number(item.get(key))
            if value is not None:
                return value
        kind = " ".join(str(item.get(key) or "") for key in kind_keys).lower()
        if any(token in kind for token in ("observed", "measured", "verified", "trusted")):
            for key in generic_keys:
                value = _number(item.get(key))
                if value is not None:
                    return value
        return None

    plays = measured_rate(
        ("observed_plays_per_hour", "observedPlaysPerHour"),
        ("plays_velocity_per_hour", "playsVelocityPerHour"),
        ("plays_velocity_kind", "play_velocity_kind", "playsVelocityKind"),
    )
    views = measured_rate(
        ("observed_views_per_hour", "observedViewsPerHour"),
        ("views_velocity_per_hour", "viewsVelocityPerHour"),
        ("views_velocity_kind", "view_velocity_kind", "viewsVelocityKind"),
    )
    shares = measured_rate(
        ("observed_shares_per_hour", "observedSharesPerHour"),
        ("shares_velocity_per_hour", "share_velocity_per_hour", "sharesVelocityPerHour"),
        ("shares_velocity_kind", "share_velocity_kind", "sharesVelocityKind"),
    )
    play_acceleration = _number(item.get("observed_plays_acceleration_per_hour2"))
    view_acceleration = _number(item.get("observed_views_acceleration_per_hour2"))
    share_acceleration = _number(item.get("observed_shares_acceleration_per_hour2"))
    likes = measured_rate(
        ("observed_likes_per_hour", "observedLikesPerHour", "observed_favorites_per_hour"),
        ("likes_velocity_per_hour", "like_velocity_per_hour", "favorites_velocity_per_hour", "likesPerHour"),
        ("likes_velocity_kind", "like_velocity_kind", "favorites_velocity_kind", "favorite_velocity_kind"),
    )
    like_acceleration = _number(item.get("observed_likes_acceleration_per_hour2"))
    shares_count = _number(item.get("shares", item.get("share_count", item.get("forwards", item.get("forward_count"))))) or 0
    likes_count = _number(item.get("likes", item.get("like_count", item.get("favorites", item.get("favorite_count"))))) or 0
    views_count = _number(item.get("views", item.get("view_count", item.get("visit_count"))))
    engagement_rate = (
        ((3 * shares_count + likes_count) / views_count * 100)
        if views_count is not None and views_count > 0 else None
    )

    # A measured counter is authoritative, even when flat/negative: never let
    # a lower-priority metric or popularity proxy conceal it.
    if plays is not None:
        return (5 if plays > 0 else -3), plays, play_acceleration if play_acceleration is not None else -1e30
    if views is not None:
        return (4 if views > 0 else -3), views, view_acceleration if view_acceleration is not None else -1e30
    if shares is not None:
        return (3 if shares > 0 else -3), shares, share_acceleration if share_acceleration is not None else -1e30
    if likes is not None:
        return (2 if likes > 0 else -3), likes, like_acceleration if like_acceleration is not None else -1e30
    if engagement_rate is not None and engagement_rate >= 1:
        return 1, engagement_rate, -1e30

    proxy = _number(item.get("views_per_hour_proxy"))
    if proxy is not None and proxy > 0:
        return 0, proxy, -1e30
    return -2, -1.0, -1e30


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
