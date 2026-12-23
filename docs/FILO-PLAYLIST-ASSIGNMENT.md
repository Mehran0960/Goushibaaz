# Filo playlist assignment

This feature is deliberately separate from the native Filo publisher.

## Scope
- Assigns public account videos to one of the account's existing playlists.
- Uses the authenticated account's live playlist list and video edit model.
- Seeds the backfill queue from the native publisher's public-verified ledger, then performs a complete paginated account inventory scan.
- On later runs, refreshes the newest account page so newly published videos enter the same queue. A successful or failed native publisher completion triggers a fresh assignment run, so future public videos are added automatically without a full-account rescan.
- Processes up to 20 videos per run and automatically self-dispatches the next batch, persists progress, and automatically dispatches the next batch while work remains in \`state/filo-playlist-assignments.json\`.
- Uses \`متفرقه\` only when no strong topic rule matches.

## Publishing isolation
- Does not change the native publisher, its workflow, cadence, account cap, source queue, or publication ledger.
- Checks GitHub Actions for queued/running native publisher jobs before each video and again immediately before each playlist-only update. If a publisher starts between the read and write, the current video remains pending without a retry penalty.
- Uses the same shared publication ledger as the publisher: the 40-minute minimum and rolling 36-per-24-hour cap determine the next eligible time. Assignment pauses 60 seconds before that deadline, then automatically resumes just after it if the publisher is not active.
- A failed or ambiguous playlist update is recorded for retry/manual review; it does not stop or change publication.
- Only \`PUT /api/v1/video/edit\` is used for the playlist field. Video upload, publish, and delete operations are not part of this tool.
- Existing metadata and video cards are compared before/after; a failed verification triggers rollback to the original form model.

## Stale publisher queue recovery

- The activity guard reads up to 100 queued/in-progress native publisher runs. Every in-progress run blocks playlist writes. A queued run blocks while it is younger than two hours; queued runs older than two hours are logged and ignored because the native publisher's job timeout is 60 minutes and historical GitHub queue records can remain stuck indefinitely without any job.
- Missing or future queued timestamps fail closed. The guard is checked before each video and again after reading its edit model immediately before the playlist-only PUT. Publisher concurrency remains separate and takes precedence; up to 20 videos are processed in one run. Completed batches self-chain while work remains; the chain pauses at the next publication window and resumes after the deadline, or after the publisher workflow completes.
