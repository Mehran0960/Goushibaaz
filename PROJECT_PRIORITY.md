# Cross-project execution priority

Owner instruction, 2026-12-04. This instruction supersedes the 2026-11-20 priority order below.

**Goushibaaz / Filo is the highest-priority project for shared resource and quota allocation.** When projects compete for scarce execution capacity, quotas, API budgets or engineering attention, prioritize Filo first. The remaining priority order is Tabdeal AI Trader second and OfferChin third. This ordering governs allocation; it does not authorize bypassing provider limits or disabling unrelated workflows when there is no actual resource conflict.

## Filo operating objectives

- Preserve continuous, reliable native Filo discovery and publishing. Use the available capacity efficiently and make a qualified publication whenever a slot is available and a candidate clears every required gate.
- The active native workflow in `.github/workflows/filo-native-republish.yml` uses two staggered UTC schedules that create **36 scheduled opportunities per day**, one every 40 minutes. This is the intended maximum operating cadence, not a promise that 36 videos will be published.
- The shared native/licensed-source publication ledger enforces a hard maximum of **36 publication operations in every rolling 24-hour window** and a minimum 40-minute gap. Rejected, pending, ambiguous and unconfirmed attempts count conservatively. Filo's own quota/cooldown is authoritative.
- Keep explicit reuse permission, audio, monetization, content safety, editorial quality, freshness, final detail checks, idempotency and public-verification requirements intact. Positive measured play/view/share/like velocity ranks first; absence of acceleration or a low/flat measured rate is not a hard veto. When measured velocity is unavailable or unhelpful, rank fresh candidates by cumulative plays, views, shares and likes, then send the strongest to authoritative detail/permission checks. Cumulative totals are never described as velocity and never prove reuse permission.
- Publish only videos previously created and published by third parties. Do not generate, synthesize, commission, or publish in-house Goushibaaz videos or puzzle-bank content. If no third-party candidate clears the required rights, file, quality, and platform checks, keep discovery and the reserve running and wait for an eligible item; never substitute self-created material.
- Preserve enough independent metric sampling to assess candidate velocity promptly. Avoid duplicate full scans that add no new independent observations, but do not slow or disable a trigger until its caller and its role in the sampling pipeline are identified.
- Protect Filo's required GitHub Actions concurrency and API capacity before allocating discretionary shared capacity to the other projects. Use available free/paid quotas efficiently; never assume a quota is available without checking its actual provider limit and remaining balance.
- The deployed Filo sampling path includes an isolated Cron in `Mehran0960/ai_news_bot/cloudflare/affilio-minute-dispatcher`: `3,13,23,33,43,53 * * * *` (every 10 minutes). It uses the dedicated `FILO_GITHUB_TOKEN` binding to dispatch only this repository's native republish workflow and returns before any OfferChin state read or dispatch. The separate Cloudflare Trend Scout Cron is discovery-only.
- The Filo-only Worker Cron supplements measured-momentum sampling; it does not grant publication capacity or bypass this repository's four-minute independent-sample floor, forty-minute publication gap or rolling 36-operation ledger. The two native 40-minute GitHub Cron expressions remain the owner of the 36 daily publication opportunities.
- Preserve the shared Worker's separate OfferChin Cron schedules. Any further change must route on the exact `controller.cron`, retain the early return for Filo-only ticks, and leave the OfferChin path unchanged unless an independently evidenced defect requires a change.

## Required behavior

- Keep this repository's existing authorized publishing destinations, credentials, state stores, deduplication and recovery protections intact.
- Keep the 40-minute / 36-opportunity schedule and rolling 36-operation guard aligned. Any schedule change must preserve the rolling cap, minimum gap, candidate-sampling quality and reliable operation.
- Keep monitoring failures, stalled workflows, rate limits, quota exhaustion, delayed state persistence and uncertain submissions. Distinguish a green workflow from a real `public_verified` publication.
- When a resource conflict exists, allocate to Goushibaaz/Filo first, Tabdeal AI Trader second, and OfferChin third. Do not consume Filo's reserved capacity for lower-priority experiments or avoidable duplicate work.
- Never expose, copy or transfer secrets or private account data between repositories.
- Record material priority, cadence or operational changes in this repository's changelog and handover documentation.
