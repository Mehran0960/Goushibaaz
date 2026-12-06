from filo_candidate_ranking import candidate_sort_key, growth_evidence


def main():
    measured = {
        "id": "measured-fast",
        "observed_views_per_hour": 140,
        "observed_views_acceleration_per_hour2": 4,
        "views_per_hour_proxy": 180,
        "age_hours": 24,
        "vertical_fit": "shorts_vertical_candidate",
        "format_fit": "language_neutral_candidate",
        "language_priority": "language-neutral candidate",
        "content_locality_score": 0,
        "title": "Unexpected sports skill",
        "views": 5000,
    }
    local_proxy = {
        "id": "popular-proxy",
        "observed_views_per_hour": None,
        "views_per_hour_proxy": 10166,
        "age_hours": 48,
        "vertical_fit": "shorts_vertical_candidate",
        "format_fit": "persian_priority",
        "language_priority": "persian",
        "content_locality_score": 4,
        "title": "طنز و خنده و دوربین مخفی",
        "views": 500000,
    }
    no_signal = {
        "id": "no-signal",
        "observed_views_per_hour": None,
        "views_per_hour_proxy": None,
        "age_hours": 1,
        "vertical_fit": "shorts_vertical_candidate",
        "format_fit": "persian_priority",
        "language_priority": "persian",
        "content_locality_score": 4,
        "title": "طنز و خنده",
        "views": 100,
    }
    flat = {
        **local_proxy,
        "id": "flat",
        "observed_views_per_hour": 0,
        "views_per_hour_proxy": 999999,
    }
    ordered = sorted([local_proxy, no_signal, flat, measured], key=candidate_sort_key, reverse=True)
    assert [item["id"] for item in ordered] == [
        "measured-fast", "popular-proxy", "no-signal", "flat"
    ], "measured growth must lead; proxy is used only when measured velocity is absent; flat is lowest"
    assert growth_evidence(measured)[0] == 4
    assert growth_evidence(local_proxy)[0] == 0
    assert growth_evidence(no_signal)[0] == -2
    assert growth_evidence(flat)[0] == -3

    same_rate_low = {**measured, "id": "same-low", "observed_views_per_hour": 100, "observed_views_acceleration_per_hour2": 1}
    same_rate_high = {**measured, "id": "same-high", "observed_views_per_hour": 100, "observed_views_acceleration_per_hour2": 8}
    assert sorted([same_rate_low, same_rate_high], key=candidate_sort_key, reverse=True)[0]["id"] == "same-high",         "measured acceleration must break ties after measured velocity"

    fallback = sorted([no_signal, local_proxy], key=candidate_sort_key, reverse=True)
    assert fallback[0]["id"] == "popular-proxy", "popularity proxy is useful when direct velocity is unavailable"
    # If sources expose multiple counters, the measured hierarchy is strict:
    # plays, views, shares, likes, weighted social engagement, then popularity proxy.
    plays = {
        **measured, "id": "plays", "observed_plays_per_hour": 80,
        "observed_views_per_hour": 5000, "observed_shares_per_hour": 700,
    }
    views = {
        **measured, "id": "views", "observed_plays_per_hour": None,
        "observed_views_per_hour": 50, "observed_shares_per_hour": 700,
    }
    shares = {
        **measured, "id": "shares", "observed_plays_per_hour": None,
        "observed_views_per_hour": None, "observed_shares_per_hour": 5,
        "views_per_hour_proxy": 100000,
    }
    likes = {
        **measured, "id": "likes", "observed_plays_per_hour": None,
        "observed_views_per_hour": None, "observed_shares_per_hour": None,
        "observed_likes_per_hour": 8, "views_per_hour_proxy": 100000,
    }
    engagement = {
        **measured, "id": "engagement", "observed_plays_per_hour": None,
        "observed_views_per_hour": None, "observed_shares_per_hour": None,
        "observed_likes_per_hour": None, "views_per_hour_proxy": 100000,
        "views": 10000, "shares": 100, "likes": 200,
    }
    proxy = {
        **measured, "id": "proxy", "observed_plays_per_hour": None,
        "observed_views_per_hour": None, "observed_shares_per_hour": None,
        "observed_likes_per_hour": None, "views_per_hour_proxy": 100000,
    }
    flat_views = {
        **measured, "id": "flat-views", "observed_plays_per_hour": None,
        "observed_views_per_hour": 0, "observed_shares_per_hour": 500,
        "views_per_hour_proxy": 1000000,
    }
    priority_order = sorted(
        [proxy, engagement, likes, shares, views, plays, flat_views],
        key=candidate_sort_key, reverse=True
    )
    assert [item["id"] for item in priority_order] == [
        "plays", "views", "shares", "likes", "engagement", "proxy", "flat-views"
    ], "measured play/view/share/like growth must precede engagement and popularity fallback"

    print("FILO_CANDIDATE_RANKING_TESTS_PASSED")


if __name__ == "__main__":
    main()
