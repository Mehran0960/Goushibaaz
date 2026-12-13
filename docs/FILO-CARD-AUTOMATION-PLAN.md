# Filo post-publication cards: implementation contract

## Current evidence
- Filo's native card editor is available from the video edit page, not the initial upload form.
- The editor supports two card types: `f` (follow) and `v` (video).
- Each card has `type`, `startTime` ([hours, minutes, seconds]), `data`, and `position`.
- The editor caps a video at five cards and exposes a save operation through the video edit API.
- Read-only probes confirmed the editor tab, card modal, and video selector. A controlled follow-card pilot was saved and re-read successfully on video Bgt6LRt; metadata remained unchanged and an encrypted rollback snapshot was retained. The video-card type v still requires a positively matched related video.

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
- Broad writes remain disabled. Any write must be a narrowly allowlisted pilot with a verified encrypted backup, one explicit card change, reload verification, and rollback on verification failure.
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

The first controlled attempt (run 49159952890) confirmed the candidate object and reached the Filo save request, but the edit API returned a normalized video-card data object with volatile fields removed. A strict deep comparison against the full selector object correctly failed. The transaction then restored the original full edit model from its encrypted backup and verified the original cards; no type-v card remained. The next revision compares only the stable rendering fields actually used by the Filo editor (video code, title, duration, image_path, image_thumb_url), plus exact type/time/position and unchanged pre-existing cards/metadata. The editor renders the selected card thumbnail from data.image_path and its label from data.title; transient player/wall paths and image_thumb_url are not retained by the edit API. The stable-field verification passed in run 49162097644: the type-v card persisted with video_code, title, duration, and image_path; the existing follow card remained unchanged; metadata matched; and the encrypted backup was retained.


### Verified type-v pilot result

The type-v card was successfully added to Bgt6LRt, recommending NDmGUlv, at 00:01:30 in position 0. The persisted card data contains the stable fields the Filo editor actually renders/uses: video_code, title, duration, and image_path. The existing follow card at 00:00:30 remains intact. The saved edit model was re-read; cardCount=2 and metadataPreserved=true. The encrypted backup remains available for the seven-day retention window. No publication or deletion was performed by the card transaction.
