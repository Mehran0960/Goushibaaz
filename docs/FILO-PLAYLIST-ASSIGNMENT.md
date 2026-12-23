# Filo playlist assignment

This feature is deliberately separate from the native Filo publisher.

## Scope
- Assigns public account videos to one of the account's existing playlists.
- Uses the authenticated account's live playlist list and video edit model.
- Seeds the backfill queue from the native publisher's public-verified ledger, then performs a complete paginated account inventory scan.
- On later runs, refreshes the newest account page so newly published videos enter the same queue.
- Processes at most one video per run and stores progress in \`state/filo-playlist-assignments.json\`.
- Uses \`متفرقه\` only when no strong topic rule matches.

## Publishing isolation
- Does not change the native publisher, its workflow, cadence, account cap, source queue, or publication ledger.
- Checks GitHub Actions for queued/running native publisher jobs before any playlist write, and checks again immediately before the single update.
- A failed or ambiguous playlist update is recorded for retry/manual review; it does not stop or change publication.
- Only \`PUT /api/v1/video/edit\` is used for the playlist field. Video upload, publish, and delete operations are not part of this tool.
- Existing metadata and video cards are compared before/after; a failed verification triggers rollback to the original form model.
