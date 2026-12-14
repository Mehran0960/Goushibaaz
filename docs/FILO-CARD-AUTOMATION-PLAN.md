# Filo post-publication cards: implementation contract

## Verified behavior
- Filo's native card editor is on the video edit page and supports `f` (follow) and `v` (related video) cards.
- Each card has `type`, `startTime` ([hours, minutes, seconds]), `data`, and `position`. Filo accepts up to five cards per video.
- The Goushibaaz follow card on `Bgt6LRt` was saved and re-read successfully. Its existing follow card remains at 00:00:30.
- The Goushibaaz related-video card on `Bgt6LRt` was also saved and re-read successfully, recommending same-account public video `NDmGUlv` at 00:01:30. Run 49162097644 returned `saved_and_verified`; `cardCount=2`, `metadataPreserved=true`, and the encrypted rollback backup was retained.
- Earlier failed type-v verification attempts rolled back to the original full edit model; they did not leave partial cards behind.

## Automatic post-publication flow (this change)
1. The native republisher writes its publication ledger first. Only records explicitly marked `public_verified` and submitted on or after `2026-12-14T00:00:00Z` are eligible.
2. The publisher then dispatches the separate `filo-card-transaction.yml` workflow using its repository-scoped GitHub token. The dispatch step is non-blocking and does not change the publish result.
3. The card workflow chooses at most one eligible target per run, checks the authenticated account and exact video code, opens the edit form, and independently verifies `status_id == 1`, unlocked edit status, and title/form consistency.
4. A follow card is added only when none exists. It is scheduled around 76% of the clip duration. For clips of at least 24 seconds, a related-video card may also be added around 42% when a distinct public video from the same account has a high-confidence topic match.
5. Related-video matching requires either at least two meaningful shared title tokens, or an equal non-empty category plus at least one shared token. Ambiguous ties, missing candidates, non-public candidates, and owner mismatches are rejected. When no safe match is available, the follow card may be added alone and the target remains eligible for a later related-video retry.
6. Existing cards are preserved; the five-card ceiling and non-overlapping timestamps are enforced. A separate idempotency ledger prevents duplicate attempts.
7. Before a write, the full edit model is saved to the Cloudflare Vault and read back for equality. After the write, the edit model is re-read and card data plus all unrelated metadata are checked. Any write/verification error triggers an attempt to restore the original complete model from the verified backup.

## Safety and scope
- Card work is strictly post-publication. It never uploads, publishes, deletes, or changes the publisher queue, cadence, audience flags, download settings, or other video metadata.
- A target not yet public, locked, or otherwise unverifiable is deferred; no write is attempted. This matters because a submitted upload is not proof that Filo has made it public.
- The current rollout fence intentionally does not backfill videos submitted before 2026-12-14 00:00 UTC. Older videos require a separately reviewed backfill, not an unrestricted batch edit.
- The workflow retains an encrypted full-model backup for seven days. The Vault validates GitHub OIDC claims against this repository, the `main` branch, and this exact transaction workflow.
- One video is processed per dispatch. A no-match result does not block the next publication. The publisher only requests card work after its publication-state persistence step succeeds; dispatch failure is logged and ignored by the publisher.

## Validation
- `scripts/test_filo_card_auto_apply.cjs` covers recency/status filters, strong related-video matching, card ordering, short-video behavior, and persisted-card checks.
- Live apply still requires the separate `auto_apply` workflow_dispatch mode and the live Filo/Vault checks above. Pure unit-test success is not a claim that the production workflow has already run.
- Existing publisher cadence and the 36-operation rolling 24-hour limit remain unchanged.
