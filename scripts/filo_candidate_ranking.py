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
    """Rank measured play/view/share/like velocity first, then cumulative totals and proxies."""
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

    plays_rate = measured_rate(
        ("observed_plays_per_hour", "observedPlaysPerHour"),
        ("plays_velocity_per_hour", "playsVelocityPerHour"),
        ("plays_velocity_kind", "play_velocity_kind", "playsVelocityKind"),
    )
    views_rate = measured_rate(
        ("observed_views_per_hour", "observedViewsPerHour"),
        ("views_velocity_per_hour", "viewsVelocityPerHour"),
        ("views_velocity_kind", "view_velocity_kind", "viewsVelocityKind"),
    )
    shares_rate = measured_rate(
        ("observed_shares_per_hour", "observedSharesPerHour"),
        ("shares_velocity_per_hour", "share_velocity_per_hour", "sharesVelocityPerHour"),
        ("shares_velocity_kind", "share_velocity_kind", "sharesVelocityKind"),
    )
    comments_rate = measured_rate(
        ("observed_comments_per_hour", "observedCommentsPerHour"),
        ("comments_velocity_per_hour", "comment_velocity_per_hour", "commentsPerHour"),
        ("comments_velocity_kind", "comment_velocity_kind", "commentsVelocityKind"),
    )
    likes_rate = measured_rate(
        ("observed_likes_per_hour", "observedLikesPerHour", "observed_favorites_per_hour"),
        ("likes_velocity_per_hour", "like_velocity_per_hour", "favorites_velocity_per_hour", "likesPerHour"),
        ("likes_velocity_kind", "like_velocity_kind", "favorites_velocity_kind", "favorite_velocity_kind"),
    )
    play_acceleration = _number(item.get("observed_plays_acceleration_per_hour2"))
    view_acceleration = _number(item.get("observed_views_acceleration_per_hour2"))
    share_acceleration = _number(item.get("observed_shares_acceleration_per_hour2"))
    comment_acceleration = _number(item.get("observed_comments_acceleration_per_hour2"))
    like_acceleration = _number(item.get("observed_likes_acceleration_per_hour2"))

    # A flat higher-priority counter cannot veto the next useful positive rate.
    if plays_rate is not None and plays_rate > 0:
        return 5, plays_rate, play_acceleration if play_acceleration is not None else -1e30
    if views_rate is not None and views_rate > 0:
        return 4, views_rate, view_acceleration if view_acceleration is not None else -1e30

    # Shares, comments and likes are one fallback layer; use only verified rates.
    engagement_rates = [rate for rate in (shares_rate, comments_rate, likes_rate)
                        if rate is not None and rate > 0]
    if engagement_rates:
        engagement_accelerations = [
            acceleration for rate, acceleration in (
                (shares_rate, share_acceleration),
                (comments_rate, comment_acceleration),
                (likes_rate, like_acceleration),
            ) if rate is not None and rate > 0 and acceleration is not None
        ]
        return 3, sum(engagement_rates), sum(engagement_accelerations) if engagement_accelerations else -1e30

    # With no measured play/view velocity, cumulative engagement outranks lifetime plays/views.
    plays = _number(item.get("plays", item.get("play_count", item.get("playCount")))) or 0
    views = _number(item.get("views", item.get("view_count", item.get("visit_count")))) or 0
    shares = _number(item.get("shares", item.get("share_count", item.get("forwards", item.get("forward_count"))))) or 0
    comments = _number(item.get("comments", item.get("comment_count", item.get("commentCount")))) or 0
    likes = _number(item.get("likes", item.get("like_count", item.get("favorites", item.get("favorite_count"))))) or 0
    engagement_total = shares + comments + likes
    if engagement_total > 0:
        return 2, engagement_total, -1e30
    if plays > 0:
        return 1, plays, -1e30
    if views > 0:
        return 0, views, -1e30

    proxy = _number(item.get("views_per_hour_proxy"))
    if proxy is not None and proxy > 0:
        return -4, proxy, -1e30
    return -5, -1.0, -1e30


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
