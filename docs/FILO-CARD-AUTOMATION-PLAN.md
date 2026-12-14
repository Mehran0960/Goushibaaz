# Filo post-publication cards: implementation contract

## Current evidence
- Filo's native card editor is available from the video edit page, not the initial upload form.
- The editor supports two card types: `f` (follow) and `v` (video).
- Each card has `type`, `startTime` ([hours, minutes, seconds]), `data`, and `position`.
- The editor caps a video at five cards and exposes a save operation through the video edit API.
- Controlled Goushibaaz pilots on Bgt6LRt verified both a follow card and a type-v related-video card (NDmGUlv); the saved form was re-read, metadata was preserved, and encrypted rollback snapshots were retained. A separate bounded automation implementation is now on branch feat/filo-card-auto-rollout; it is not active until CI passes and the PR is merged.

## Required execution order
1. Confirm a unique video code and verify that the video is public and active.
2. Open that exact video's edit form and verify its title and status.
3. Read the current video metadata and existing cards.
4. Store the complete edit-form model in the encrypted rollback vault and verify the backup round-trip before any write.
5. Add a follow card only if an equivalent one does not already exist.
6. Add a video card only when a relevant, public video from the same account has been positively identified.
7. Keep the card count at or below five; use non-overlapping, sensible timestamps before the final seconds of the video.
8. Save once, then reload the edit form and verify the persisted card list and all pre-existing metadata.
9. If verification fails, restore the original complete model from the verified backup and confirm restoration.
10. Record a per-video idempotency result so retries cannot create duplicates.

## Non-negotiable safety rules
- This is a post-publication enhancement, never a prerequisite for upload or publication.
- Any card-editor error is isolated and must not change a successful publication result, retry an upload, or block the next scheduled publication.
- Never edit a pending, unconfirmed, locked, or ambiguously identified video.
- Preserve title, description, category, playlist, visibility/status, comments, audience flags, download/republication settings, thumbnail, and all unrelated metadata exactly.
- Never submit a guessed or partial edit payload. The current edit API uses a full video model; read the complete model first and compare before/after.
- Unbounded writes remain disabled. The bounded scheduled rollout may modify at most one eligible target video per transaction run, and may add only missing cards within the five-card maximum. Every write requires a verified encrypted backup, exact target identity, reload verification, and rollback on verification failure.
- If the video-card selector cannot be opened or a relevant same-account video cannot be verified, omit the video card; do not choose randomly.

## Acceptance criteria
- Unit tests cover card construction, timestamp bounds, five-card limit, duplicate detection, and missing related-video behavior.
- Integration test demonstrates one follow card saved and reloaded without changing any unrelated metadata.
- A second run is idempotent.
- Injected login, selector, API, timeout, and verification failures leave publication status unchanged and do not trigger another upload.
- The production publisher's existing schedule, cadence, queue, and account-level limits remain unchanged.


## Controlled type-v video-card pilot

A candidate for the existing Goushibaaz bike-in-forest video is the same-account public video «آشپزی در طبیعت چالش و سرگرمی کلیپ». Both titles point to an outdoor/nature theme. The pilot is narrowly fixed to target Bgt6LRt, related video NDmGUlv, start time 00:01:30, and position 0. The selector's own API returns the complete video object; that full object, not a guessed partial object, is used as card data.

The pilot remains conditional on rechecking that both videos are public, the candidate belongs to the same account, the target is unlocked and long enough, the relationship check passes, and the full-model backup round-trip succeeds. Any failure stops before PUT. If the post-save reload or metadata comparison fails, the original full model is restored. No other video code or candidate can be supplied to this pilot.


### Type-v pilot: server-normalized data and rollback

The first controlled attempt (run 49159952890) confirmed the candidate object and reached the Filo save request, but the edit API returned a normalized video-card data object with volatile fields removed. A strict deep comparison against the full selector object correctly failed. The transaction then restored the original full edit model from its encrypted backup and verified the original cards; no type-v card remained. The next revision compares only the stable rendering fields actually used by the Filo editor (video code, title, duration, image_path, image_thumb_url), plus exact type/time/position and unchanged pre-existing cards/metadata. The editor renders the selected card thumbnail from data.image_path and its label from data.title; transient player/wall paths and image_thumb_url are not retained by the edit API. The pilot must pass this stable-field verification before it can be considered successful.


## Bounded automated rollout — implementation on feature branch
- The independent transaction workflow is dispatched every 30 minutes by the existing ChatGPT dispatch bridge. It is invoked as workflow_dispatch so the current Cloudflare Vault OIDC allowlist is not weakened.
- Each run reads only this repository's own Filo publication ledgers and processes at most one eligible target video. The publisher, upload queue, 40-minute publication spacing, 36-per-rolling-24-hour cap, and state ledger are not changed by the card script.
- A target must exist in the project ledger, be confirmed public by the authenticated account's own-video list, be unlocked, and pass an exact video-code/title identity check in the edit form. Pending-review and ambiguous videos are skipped.
- A follow card is added only when none exists. A type-v card is added only if a public video from the same project/account passes the conservative topic-family/token match. If no valid related video exists, no video card is guessed.
- The script enforces the five-card maximum, chooses non-overlapping timestamps based on target duration, backs up the complete edit model before any write, reloads to verify the card array and all unrelated metadata, and restores the original model if verification fails.
- To avoid starving the archive, each run examines the newest 24 ledger videos plus a rotating 96-video slice of older records, selected by the transaction workflow run number. Each eligible historical video will therefore re-enter the scan window over successive runs.
- The automation is deliberately post-publication and non-blocking. CI/merge is required before the scheduled bridge can invoke it on main.
