from filo_candidate_ranking import candidate_sort_key, growth_evidence


def main():
    measured_views = {
        "id": "measured-views", "observed_views_per_hour": 140,
        "observed_views_acceleration_per_hour2": 4, "views_per_hour_proxy": 180,
        "age_hours": 24, "views": 5000,
    }
    measured_plays = {
        "id": "measured-plays", "observed_plays_per_hour": 8,
        "observed_views_per_hour": 9000, "plays": 100, "views": 900000,
        "age_hours": 24,
    }
    popular_views = {
        "id": "popular-views", "observed_views_per_hour": 0,
        "views_per_hour_proxy": 10166, "views": 500000, "age_hours": 48,
    }
    stalled_high_views = {
        "id": "stalled-high-views", "observed_views_per_hour": 0,
        "views_per_hour_proxy": 999999, "views": 800000, "age_hours": 12,
    }
    cumulative_plays = {
        "id": "cumulative-plays", "observed_plays_per_hour": 0,
        "plays": 2000, "views": 10000, "age_hours": 12,
    }
    measured_engagement = {
        "id": "measured-engagement",
        "observed_comments_per_hour": 24,
        "comments_velocity_kind": "observed",
        "observed_shares_per_hour": 12,
        "shares_velocity_kind": "observed",
        "age_hours": 12,
    }
    cumulative_shares = {"id": "cumulative-shares", "shares": 250, "age_hours": 12}
    cumulative_likes = {"id": "cumulative-likes", "likes": 700, "age_hours": 12}
    proxy_only = {"id": "proxy-only", "views_per_hour_proxy": 8000, "age_hours": 24}
    no_signal = {"id": "no-signal", "age_hours": 1}

    ordered = sorted(
        [popular_views, measured_views, no_signal, stalled_high_views,
         measured_plays, measured_engagement, cumulative_plays,
         cumulative_shares, cumulative_likes, proxy_only],
        key=candidate_sort_key, reverse=True,
    )
    assert [item["id"] for item in ordered] == [
        "measured-plays", "measured-views", "measured-engagement",
        "cumulative-likes", "cumulative-shares", "cumulative-plays",
        "stalled-high-views", "popular-views", "proxy-only", "no-signal",
    ]

    assert growth_evidence(measured_plays)[0] == 5
    assert growth_evidence(measured_views)[0] == 4
    assert growth_evidence(measured_engagement)[0] == 3
    assert growth_evidence(cumulative_plays)[0] == 1
    assert growth_evidence(popular_views)[0] == 0
    assert growth_evidence(cumulative_shares)[0] == 2
    assert growth_evidence(cumulative_likes)[0] == 2
    assert growth_evidence(proxy_only)[0] == -4
    assert growth_evidence(no_signal)[0] == -5

    zero_play_rate = {
        "id": "zero-play-rate", "observed_plays_per_hour": 0,
        "observed_views_per_hour": 50, "plays": 0, "views": 900,
    }
    assert growth_evidence(zero_play_rate)[0] == 4

    unverified_comments = {
        "comments_velocity_per_hour": 5000,
        "comments_velocity_kind": "estimated",
        "comments": 10,
        "age_hours": 12,
    }
    assert growth_evidence(unverified_comments)[0] == 2, (
        "unverified engagement velocity must be ignored, but actual engagement totals remain a fallback"
    )

    same_rate_low = {
        "id": "same-low", "observed_views_per_hour": 100,
        "observed_views_acceleration_per_hour2": 1,
    }
    same_rate_high = {
        "id": "same-high", "observed_views_per_hour": 100,
        "observed_views_acceleration_per_hour2": 8,
    }
    assert sorted([same_rate_low, same_rate_high], key=candidate_sort_key, reverse=True)[0]["id"] == "same-high"
    print("FILO_CANDIDATE_RANKING_TESTS_PASSED")


if __name__ == "__main__":
    main()
