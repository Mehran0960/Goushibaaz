import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from social_discovery import attach_view_trajectory, rotating_batch, rotating_query_index, select_language_weighted_queries, youtube_search_due, platform, is_video_post, QUERIES, TREND_SCAN_WINDOW_SECONDS, BING_ROTATION_WINDOW_SECONDS
from follower_growth import expected_platform_for_query


class ViewTrajectoryPersistenceTests(unittest.TestCase):
    def test_compact_platform_history_produces_observed_velocity(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        previous = [{
            "id": "stable-video-id",
            "url": "https://t.me/example/123",
            "source": "telegram_native_video",
            "metric_evidence": "native_telegram_public_post_counter",
            "last_views": 1000,
            "last_seen_at": (now - timedelta(hours=1)).isoformat(),
            "history": [{
                "at": (now - timedelta(hours=1)).isoformat(),
                "views": 1000,
            }],
        }]
        current = [{
            "id": "stable-video-id",
            "url": "https://t.me/example/123",
            "source": "telegram_native_video",
            "metric_evidence": "native_telegram_public_post_counter",
            "views": 1600,
            "age_hours": 2,
        }]
        result = attach_view_trajectory(current, previous, now)[0]
        self.assertEqual(result["views_velocity_kind"], "observed")
        self.assertEqual(result["views_delta_last_interval"], 600)
        self.assertAlmostEqual(result["views_velocity_per_hour"], 600.0)

    def test_rapid_latest_snapshot_does_not_discard_older_usable_history(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        previous = [{
            "id": "stable-video-id",
            "source": "telegram_native_video",
            "metric_evidence": "native_telegram_public_post_counter",
            "views": 1500,
            "metrics_observed_at": (now - timedelta(seconds=30)).isoformat(),
            "views_history": [
                {
                    "observed_at": (now - timedelta(hours=1)).isoformat(),
                    "views": 1000,
                },
                {
                    "observed_at": (now - timedelta(seconds=30)).isoformat(),
                    "views": 1500,
                },
            ],
        }]
        current = [{
            "id": "stable-video-id",
            "source": "telegram_native_video",
            "metric_evidence": "native_telegram_public_post_counter",
            "views": 1600,
            "age_hours": 2,
        }]
        result = attach_view_trajectory(current, previous, now)[0]
        self.assertEqual(result["views_velocity_kind"], "observed")
        self.assertEqual(result["views_delta_last_interval"], 600)
        self.assertAlmostEqual(result["views_velocity_per_hour"], 600.0)

    def test_non_increasing_views_are_not_misreported_as_growth(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        previous = [{
            "id": "stable-video-id",
            "source": "telegram_native_video",
            "metric_evidence": "native_telegram_public_post_counter",
            "last_views": 1000,
            "last_seen_at": (now - timedelta(hours=1)).isoformat(),
            "history": [{
                "at": (now - timedelta(hours=1)).isoformat(),
                "views": 1000,
            }],
        }]
        current = [{
            "id": "stable-video-id",
            "source": "telegram_native_video",
            "metric_evidence": "native_telegram_public_post_counter",
            "views": 900,
            "age_hours": 2,
        }]
        result = attach_view_trajectory(current, previous, now)[0]
        self.assertEqual(result["views_velocity_kind"], "observed")
        self.assertEqual(result["views_delta_last_interval"], -100)
        self.assertLess(result["views_velocity_per_hour"], 0)


class TrustedMetricProvenanceTests(unittest.TestCase):
    def test_search_result_view_hints_never_become_observed_velocity(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        previous = [{
            "id": "search-video",
            "source": "bing_search",
            "metric_evidence": "unverified_search_result_text",
            "views": 9000,
            "views_history": [{
                "observed_at": (now - timedelta(hours=1)).isoformat(),
                "views": 9000,
            }],
        }]
        current = [{
            "id": "search-video",
            "url": "https://www.instagram.com/reel/Abc123/",
            "source": "firecrawl_search",
            "views": 15000,
            "likes": 400,
            "age_hours": 1,
        }]
        result = attach_view_trajectory(current, previous, now)[0]
        self.assertEqual(result["views_velocity_kind"], "unverified")
        self.assertEqual(result["views_velocity_per_hour"], 0.0)
        self.assertEqual(result["views"], 0)
        self.assertEqual(result["unverified_metrics"]["views"], 15000)
        self.assertEqual(result["metric_evidence"], "unverified_search_result_text")
        self.assertEqual(result["views_history"], [])

    def test_official_youtube_counter_is_eligible_for_observed_velocity(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        previous = [{
            "id": "youtube-video",
            "source": "youtube_public_api",
            "metric_evidence": "native_youtube_api_statistics",
            "views": 2000,
            "metrics_observed_at": (now - timedelta(hours=1)).isoformat(),
            "views_history": [{
                "observed_at": (now - timedelta(hours=1)).isoformat(),
                "views": 2000,
            }],
        }]
        current = [{
            "id": "youtube-video",
            "source": "youtube_public_api",
            "metric_evidence": "native_youtube_api_statistics",
            "views": 2600,
            "age_hours": 2,
        }]
        result = attach_view_trajectory(current, previous, now)[0]
        self.assertEqual(result["views_velocity_kind"], "observed")
        self.assertEqual(result["views_delta_last_interval"], 600)
        self.assertAlmostEqual(result["views_velocity_per_hour"], 600.0)

    def test_official_youtube_likes_and_comments_get_observed_histories(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        previous = [{
            "id": "youtube-engagement",
            "source": "youtube_public_api",
            "metric_evidence": "native_youtube_api_statistics",
            "views": 2000,
            "likes": 120,
            "comments": 22,
            "metrics_observed_at": (now - timedelta(hours=1)).isoformat(),
        }]
        current = [{
            "id": "youtube-engagement",
            "url": "https://www.youtube.com/watch?v=engagement01",
            "source": "youtube_public_api",
            "metric_evidence": "native_youtube_api_statistics",
            "views": 2600,
            "likes": 240,
            "comments": 42,
            "age_hours": 2,
        }]
        result = attach_view_trajectory(current, previous, now)[0]
        self.assertEqual(result["likes_velocity_kind"], "observed")
        self.assertEqual(result["comments_velocity_kind"], "observed")
        self.assertEqual(result["likes_velocity_per_hour"], 120.0)
        self.assertEqual(result["comments_velocity_per_hour"], 20.0)
        self.assertEqual(len(result["likes_history"]), 2)
        self.assertEqual(len(result["comments_history"]), 2)

class RotatingDiscoveryBatchTests(unittest.TestCase):
    def test_six_telegram_batches_cover_all_channels_without_overlap(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        channels = [f"channel-{i}" for i in range(48)]
        self.assertEqual(TREND_SCAN_WINDOW_SECONDS, 5 * 60)
        batches = [
            rotating_batch(channels, now + timedelta(minutes=5 * slot),
                           batch_size=8, window_seconds=TREND_SCAN_WINDOW_SECONDS)
            for slot in range(6)
        ]
        self.assertTrue(all(len(batch) == 8 for batch in batches))
        self.assertEqual(len(set().union(*(set(batch) for batch in batches))), len(channels))
        for index, batch in enumerate(batches):
            for other in batches[index + 1:]:
                self.assertFalse(set(batch) & set(other))
        self.assertEqual(
            batches[0],
            rotating_batch(channels, now + timedelta(minutes=30),
                           batch_size=8, window_seconds=TREND_SCAN_WINDOW_SECONDS)
        )
        self.assertEqual(
            batches[0],
            rotating_batch(channels, now + timedelta(minutes=4),
                           batch_size=8, window_seconds=TREND_SCAN_WINDOW_SECONDS)
        )

    def test_six_chart_batches_cover_all_region_category_pairs(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        buckets = [(region, category) for region in ["US", "GB", "CA", "IN", "BR", "DE", "TR", "AU"]
                   for category in ["15", "17", "23", "24", "26", "28"]]
        batches = [
            rotating_batch(buckets, now + timedelta(minutes=5 * slot),
                           batch_size=8, window_seconds=TREND_SCAN_WINDOW_SECONDS)
            for slot in range(6)
        ]
        for index, batch in enumerate(batches):
            for other in batches[index + 1:]:
                self.assertFalse(set(batch) & set(other))
        self.assertEqual(set().union(*(set(batch) for batch in batches)), set(buckets))

    def test_youtube_search_budget_is_spread_across_the_day(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        ledger = {"youtube_search_last_at": (now - timedelta(minutes=40)).isoformat()}
        self.assertFalse(youtube_search_due(ledger, now))
        self.assertTrue(youtube_search_due(ledger, now + timedelta(minutes=8)))

    def test_full_web_query_pool_rotates_without_skipping_entries(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        self.assertEqual(BING_ROTATION_WINDOW_SECONDS, 5 * 60)
        indexes = {
            rotating_query_index(
                now + timedelta(minutes=5 * slot),
                query_count=len(QUERIES),
                window_seconds=BING_ROTATION_WINDOW_SECONDS,
            )
            for slot in range(len(QUERIES))
        }
        self.assertEqual(indexes, set(range(len(QUERIES))))

    def test_five_minute_free_scan_rotates_through_full_multi_platform_pool(self):
        now = datetime(2026, 10, 30, 12, 0, tzinfo=timezone.utc)
        selected_batches = [
            select_language_weighted_queries(
                QUERIES,
                now + timedelta(minutes=5 * slot),
                count=1,
                window_seconds=BING_ROTATION_WINDOW_SECONDS,
            )
            for slot in range(3 * len(QUERIES))
        ]
        covered = {query for batch in selected_batches for query in batch}
        self.assertEqual(covered, set(QUERIES))
        self.assertTrue(all(len(batch) == 1 for batch in selected_batches))
        self.assertNotEqual(selected_batches[0], selected_batches[1])

    def test_persian_first_queries_cover_social_platforms(self):
        targets = {
            "facebook": "site:facebook.com/reel/",
            "reddit": "site:reddit.com/r/videos/comments/",
            "vimeo": "site:vimeo.com/",
            "dailymotion": "site:dailymotion.com/video/",
            "snapchat": "site:snapchat.com/spotlight/",
            "likee": "site:likee.video/",
            "kwai": "site:kwai.com/short-video/",
            "bilibili": "site:bilibili.com/video/",
            "twitch": "site:clips.twitch.tv/",
            "rumble": "site:rumble.com/v",
            "rutube": "site:rutube.ru/video/",
            "vk": "site:vk.com/video-",
            "vkvideo": "site:vkvideo.ru/video/",
            "threads_com": "site:threads.com/@*/post/",
            "threads_net": "site:threads.net/@*/post/",
            "sharechat": "site:sharechat.com/video/",
            "moj": "site:mojapp.in/",
        }
        for label, prefix in targets.items():
            matching = [
                query for query in QUERIES
                if prefix in query and any("\u0600" <= ch <= "\u06ff" for ch in query)
            ]
            with self.subTest(platform=label):
                self.assertTrue(matching, f"no Persian-targeted query for {label}")
                for query in matching:
                    self.assertEqual(expected_platform_for_query(query), "vk" if label == "vkvideo" else "threads" if label.startswith("threads_") else label)

        self.assertTrue(any("site:instagram.com/reel/" in q and any("\u0600" <= ch <= "\u06ff" for ch in q) for q in QUERIES))
        self.assertTrue(any("site:tiktok.com/@*/video/" in q and any("\u0600" <= ch <= "\u06ff" for ch in q) for q in QUERIES))

class AdditionalPlatformDiscoveryTests(unittest.TestCase):
    def test_new_short_video_domains_are_recognized(self):
        cases = [
            ("https://www.snapchat.com/spotlight/Abc_123", "snapchat"),
            ("https://likee.video/@creator/video/98765", "likee"),
            ("https://www.kwai.com/short-video/xyz_987", "kwai"),
            ("https://www.bilibili.com/video/BV1xx411c7mD", "bilibili"),
            ("https://rutube.ru/video/a930fc3d073038eaf4fdc962e0e6b5cb/", "rutube"),
            ("https://vk.com/video-123_456", "vk"),
            ("https://www.threads.com/@creator/post/Abc_123", "threads"),
            ("https://sharechat.com/video/abc12345", "sharechat"),
            ("https://mojapp.in/@creator/video/abc12345", "moj"),
            ("https://www.pexels.com/video/close-up-of-a-cat-12345/", "pexels"),
            ("https://pixabay.com/videos/kitten-cat-cute-123456/", "pixabay"),
            ("https://commons.wikimedia.org/wiki/File:Example_video.webm", "wikimedia_commons"),
        ]
        for url, expected in cases:
            with self.subTest(url=url):
                self.assertEqual(platform(url), expected)
                self.assertTrue(is_video_post(url))

    def test_profile_pages_are_not_video_candidates(self):
        urls = [
            "https://www.snapchat.com/creator", "https://likee.video/@creator",
            "https://www.kwai.com/@creator", "https://www.bilibili.com/",
            "https://rutube.ru/", "https://vk.com/video", "https://www.threads.com/@creator",
            "https://sharechat.com/", "https://mojapp.in/", "https://www.pexels.com/videos/",
            "https://pixabay.com/videos/", "https://commons.wikimedia.org/wiki/Main_Page"
        ]
        for url in urls:
            with self.subTest(url=url):
                self.assertFalse(is_video_post(url))

    def test_search_domains_are_matched_to_expected_platform(self):
        checks = [
            ("site:snapchat.com/spotlight funny", "snapchat"),
            ("site:likee.video funny", "likee"),
            ("site:kwai.com/short-video sports", "kwai"),
            ("site:bilibili.com/video 搞笑", "bilibili"),
            ("site:rutube.ru/video/ смешное", "rutube"),
            ("site:vk.com/video- клип", "vk"),
            ("site:threads.com/@*/post/ video", "threads"),
            ("site:sharechat.com/video/ funny", "sharechat"),
            ("site:mojapp.in/ viral video", "moj"),
            ("site:pexels.com/video/ vertical", "pexels"),
            ("site:pixabay.com/videos/ nature", "pixabay"),
            ("site:commons.wikimedia.org/wiki/File: webm", "wikimedia_commons")
        ]
        for query, expected in checks:
            with self.subTest(query=query):
                self.assertEqual(expected_platform_for_query(query), expected)

if __name__ == "__main__":
    unittest.main()
