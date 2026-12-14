import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "trend_intelligence"))

from follower_growth import annotate_candidate, rank_candidates, retention_potential


class RetentionPotentialTests(unittest.TestCase):
    def test_open_loop_and_payoff_raise_metadata_proxy(self):
        strong = retention_potential({
            "duration_seconds": 16,
            "title": "Wait until the final reveal: impossible trick",
        })
        plain = retention_potential({
            "duration_seconds": 75,
            "title": "A general video",
        })
        self.assertGreater(strong, plain)

    def test_replay_cue_is_recognized(self):
        self.assertGreater(
            retention_potential({"duration_seconds": 20, "title": "Optical illusion puzzle"}),
            retention_potential({"duration_seconds": 20, "title": "Simple clip"}),
        )

    def test_cross_region_youtube_chart_signal_increases_priority(self):
        base = {
            "url": "https://www.youtube.com/watch?v=example",
            "title": "Amazing science demonstration",
            "description": "A short visual science experiment",
            "platform": "youtube",
            "source": "youtube_global_chart",
            "age_hours": 2,
            "views": 50000,
            "likes": 2000,
            "comments": 100,
            "views_velocity_per_hour": 5000,
            "views_velocity_kind": "observed",
            "duration_seconds": 20,
            "chart_rank": 2,
        }
        one_region = annotate_candidate({**base, "chart_region_count": 1})
        four_regions = annotate_candidate({**base, "chart_region_count": 4})
        self.assertGreater(four_regions["youtube_chart_signal_score"], one_region["youtube_chart_signal_score"])
        self.assertGreater(four_regions["follow_growth_score"], one_region["follow_growth_score"])

    def test_rank_candidates_follow_measured_growth_then_social_fallback_hierarchy(self):
        base = {
            "description": "A concise and interesting video",
            "platform": "youtube",
            "source": "youtube_global_chart",
            "age_hours": 2,
            "duration_seconds": 18,
        }
        candidates = [
            {**base, "url": "https://example.com/plays", "title": "Play velocity candidate",
             "plays": 300, "plays_velocity_per_hour": 30, "plays_velocity_kind": "observed",
             "views": 50000, "views_velocity_per_hour": 5000, "views_velocity_kind": "observed"},
            {**base, "url": "https://example.com/views", "title": "View velocity candidate",
             "views": 20000, "views_velocity_per_hour": 200, "views_velocity_kind": "observed"},
            {**base, "url": "https://example.com/engagement", "title": "Measured engagement candidate",
             "views": 10000, "likes": 300, "comments": 90, "shares": 40,
             "likes_velocity_per_hour": 12, "likes_velocity_kind": "observed",
             "comments_velocity_per_hour": 18, "comments_velocity_kind": "observed",
             "shares_velocity_per_hour": 5, "shares_velocity_kind": "observed"},
            {**base, "url": "https://example.com/social-total", "title": "Cumulative social candidate",
             "views": 90000, "likes": 1000, "comments": 400, "shares": 200,
             "views_velocity_per_hour": 99999, "views_velocity_kind": "estimated_from_lifetime_views"},
            {**base, "url": "https://example.com/cumulative-plays", "title": "Cumulative plays candidate",
             "plays": 25000},
            {**base, "url": "https://example.com/cumulative-views", "title": "Cumulative views candidate",
             "views": 1000000, "views_velocity_per_hour": 900000,
             "views_velocity_kind": "estimated_from_lifetime_views"},
            {**base, "url": "https://example.com/no-signal", "title": "No signal candidate"},
        ]
        ranked = rank_candidates(candidates)
        self.assertEqual(
            [row["url"].rsplit("/", 1)[-1] for row in ranked],
            ["plays", "views", "engagement", "social-total", "cumulative-plays", "cumulative-views", "no-signal"],
        )
        self.assertEqual(ranked[0]["growth_priority_signal"], "observed_play_velocity")
        self.assertEqual(ranked[1]["growth_priority_signal"], "observed_view_velocity")
        self.assertEqual(ranked[2]["growth_priority_signal"], "observed_social_engagement_velocity")
        self.assertEqual(ranked[2]["combined_engagement_velocity_per_hour"], 35)
        self.assertEqual(ranked[3]["growth_priority_signal"], "cumulative_social_engagement")
        self.assertEqual(ranked[5]["growth_priority_tier"], 6)

    def test_annotated_score_does_not_claim_measured_watch_time(self):
        result = annotate_candidate({
            "url": "https://t.me/example/123",
            "title": "قبل و بعد؛ نتیجه نهایی",
            "description": "یک تغییر غیرمنتظره",
            "platform": "telegram",
            "source": "telegram_native_video",
            "age_hours": 2,
            "views": 12000,
            "views_velocity_per_hour": 1500,
            "views_velocity_kind": "observed",
            "duration_seconds": 15,
        })
        self.assertIn("retention_potential_score", result)
        self.assertEqual(result["retention_evidence_basis"], "metadata_proxy_not_measured_watch_time")
        self.assertIs(result["watch_time_observed"], False)


if __name__ == "__main__":
    unittest.main()
