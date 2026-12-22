# Worked Examples

Companion to `verify-agent-output`. Every id, URL, and timestamp below is invented.

## Expected Outcome Specification

An example specification for Step 1:

```yaml
expected_outcome:
  existence:
    - path: "output/report.html"
    - path: "output/data.csv"
  shape:
    - file: "output/data.csv"
      columns: ["id", "name", "score", "grade"]
      min_rows: 100
  content:
    - file: "output/data.csv"
      column: "score"
      range: [0, 100]
    - file: "output/report.html"
      contains: ["Summary", "Methodology", "Results"]
  behavior:
    - command: "Rscript -e 'testthat::test_dir(\"tests\")'"
      exit_code: 0
  consistency:
    - check: "row_count"
      source: "input/raw.csv"
      target: "output/data.csv"
      tolerance: 0
```

## Evidence Record

The evidence types of Step 2, captured as one record:

```yaml
evidence:
  timing:
    started_at: "2026-03-12T10:00:00Z"
    completed_at: "2026-03-12T10:04:32Z"
    duration_seconds: 272
  checksums:
    - file: "output/data.csv"
      sha256: "a1b2c3..."
    - file: "output/report.html"
      sha256: "d4e5f6..."
  test_results:
    total: 24
    passed: 24
    failed: 0
    skipped: 0
  diff_summary:
    files_changed: 3
    insertions: 47
    deletions: 12
  tool_versions:
    r: "4.5.2"
    testthat: "3.2.1"
```

## Evidence Commands

Practical commands for generating the evidence types of Step 2:

```bash
# Checksums
sha256sum output/data.csv output/report.html > evidence/checksums.txt

# Row counts
wc -l < input/raw.csv > evidence/input_rows.txt
wc -l < output/data.csv > evidence/output_rows.txt

# Test results (R)
Rscript -e "results <- testthat::test_dir('tests'); cat(format(results))" > evidence/test_results.txt

# Git diff summary
git diff --stat HEAD~1 > evidence/diff_summary.txt

# Timing (wrap the actual command)
start_time=$(date +%s)
# ... do the work ...
end_time=$(date +%s)
echo "duration_seconds: $((end_time - start_time))" > evidence/timing.txt
```

## Validation Commands

Validation checks by category, for Step 3:

```bash
# Existence
for file in output/report.html output/data.csv; do
  test -f "$file" && echo "PASS: $file exists" || echo "FAIL: $file missing"
done

# Shape (CSV column check)
head -1 output/data.csv | tr ',' '\n' | sort > /tmp/actual_cols.txt
echo -e "grade\nid\nname\nscore" > /tmp/expected_cols.txt
diff /tmp/expected_cols.txt /tmp/actual_cols.txt && echo "PASS: columns match" || echo "FAIL: column mismatch"

# Row count
actual_rows=$(wc -l < output/data.csv)
[ "$actual_rows" -ge 101 ] && echo "PASS: $actual_rows rows (>= 100 + header)" || echo "FAIL: only $actual_rows rows"

# Content range check (R)
Rscript -e '
  d <- read.csv("output/data.csv")
  stopifnot(all(d$score >= 0 & d$score <= 100))
  cat("PASS: all scores in [0, 100]\n")
'

# Behavior
Rscript -e "testthat::test_dir('tests')" && echo "PASS: tests pass" || echo "FAIL: tests fail"

# Consistency (row count preserved)
input_rows=$(wc -l < input/raw.csv)
output_rows=$(wc -l < output/data.csv)
[ "$input_rows" -eq "$output_rows" ] && echo "PASS: row count preserved" || echo "FAIL: $input_rows -> $output_rows"
```

## Completion Receipts

The cases below go with Step 3.5.

### A Write That Stays Absent

An agent posts a status update to a team channel through a chat API. The API answers `201 Created` with a message id. The next actor is the on-call engineer, who reads the channel in the desktop client; the client reads the channel history endpoint, which is served from a replica.

The write and the first read:

```yaml
completion_receipt:
  intended_effect: "post the 09:00 status update to the on-call channel"
  effect: write
  next_actor: "on-call engineer reading the channel"
  observer_surface: "GET /channels/oncall/history (the client's read path)"
  witness_failure_domain:
    writer_path: "POST /channels/oncall/messages (bot token)"
    read_path: "history endpoint, served from a read replica"
    shared_dependencies: ["chat API gateway"]
  write_receipt: {id: "msg-5521", returned_at: "2026-08-18T09:00:02Z"}
  prior_hash: null                 # a new message: nothing there before the write
  intent_hash: "sha256:3f1c..."
  canonical_hash: null
  target_level: usable_by_actor    # visible | usable_by_actor
  claim_level: accepted            # the rung reached so far
  check:
    outcome: absent
    checked_by: "orchestrator"
    at: "2026-08-18T09:00:30Z"
    evidence: "history has no msg-5521 (newest is msg-5519)"
  expires_at: "2026-08-18T09:05:00Z"
  expiry_action: ask               # observe | draft | ask | abort
```

This is `written_pending_observer_visibility`. Replica lag is a normal cause, so the orchestrator re-reads the history every 30 seconds until `expires_at`, which is an observation retry and is free. It does not re-post: the first write may yet appear, and a second post would leave two.

At 09:05 the history still has no `msg-5521`. The receipt keeps `outcome: absent` (nothing was found, which contradicts nothing, and with `prior_hash` null there is no earlier content that could still be showing) and its `expiry_action` fires: a human is asked, with a structured disagreement in the Step 6 format.

```yaml
verification_result: FAIL
deliverable: "status update msg-5521"
timestamp: "2026-08-18T09:05:01Z"
failures:
  - check: "visibility on the on-call channel"
    expected: "msg-5521 in GET /channels/oncall/history by 09:05:00Z"
    actual: "absent in 10 reads, 09:00:30Z to 09:05:00Z"
    severity: error
    note: "write accepted (201, msg-5521); never visible on the next actor's surface"
passes:
  - check: "write accepted"
recommendation: >
  Do not re-post. Ask the channel owner whether msg-5521 exists (moderation
  queue, wrong channel id, replica outage), and re-send only with their
  confirmation or an idempotency key the API honours.
```

### An Update Behind a Lagging Replica

An agent resolves support ticket T-2291 through a helpdesk API: it changes `status` from `open` to `resolved` and adds the agreed resolution note. The next actor is the customer, whose support portal reads the ticket from a read replica. Before the write, the agent read the ticket through the portal's read path and kept the hash of its canonical fields as `prior_hash`.

```yaml
completion_receipt:
  intended_effect: "resolve ticket T-2291 with the agreed resolution note"
  effect: write
  next_actor: "customer viewing T-2291 in the support portal"
  observer_surface: "GET /portal/tickets/T-2291 (the portal's read path)"
  witness_failure_domain:
    writer_path: "PATCH /tickets/T-2291 (agent API token)"
    read_path: "portal API, served from a read replica"
    shared_dependencies: ["helpdesk primary database"]
  write_receipt: {id: "T-2291", returned_at: "2026-08-18T14:02:10Z"}
  prior_hash: "sha256:7d40..."     # status open, no resolution note
  intent_hash: "sha256:c2e9..."    # status resolved, the agreed note
  canonical_hash: "sha256:7d40..."
  target_level: usable_by_actor
  claim_level: accepted
  check:
    outcome: absent
    checked_by: "orchestrator"
    at: "2026-08-18T14:02:40Z"
    evidence: "portal shows status open and no note; canonical_hash equals prior_hash"
  expires_at: "2026-08-18T14:12:00Z"
  expiry_action: ask
```

The read found nothing of the claimed effect, only the state recorded before the write, so inside the window it is replica lag: `absent`, and pending. The orchestrator re-reads and does not re-send the update.

`prior_hash` is what tells this read apart from two that are not pending. A read whose hash matches neither `prior_hash` nor `intent_hash` (status `closed`, or another ticket's note) is `failed` at once: lag cannot produce content that was never written. At 14:12 a receipt still `absent` runs its `expiry_action` and asks a human; a prior-state read after that is `failed` too, since lag no longer explains it, and the orchestrator stops and reports it (Step 6). Without `prior_hash`, the first two would look alike: a `canonical_hash` that differs from `intent_hash`, from lag or from wrong content.

At 14:03:30 the portal shows the ticket resolved with the agreed note: `canonical_hash` equals `intent_hash`, the check is `verified`, and `claim_level` reaches `usable_by_actor`.

### An Irreversible Effect with an Outside Witness

An agent pays a supplier invoice through a payment provider's API. Money movement is on the outside-witness list, so a read back through the same provider is not enough: if the provider's own systems disagree with the bank, every provider surface can show the same wrong answer. The provider's own answer goes in `check`, and the bank's in `witness_check`.

```yaml
completion_receipt:
  intended_effect: "pay invoice INV-0042, 1,250.00 EUR, to supplier S-17"
  effect: write
  next_actor: "accounts payable, reconciling the bank statement"
  observer_surface: "GET /payouts/po-7781 (provider API, read-only key)"
  witness_failure_domain:
    writer_path: "payment provider API (POST /payouts)"
    read_path: "provider API, read-only key"
    shared_dependencies: ["the provider's payout ledger"]
  write_receipt: {id: "po-7781", returned_at: "2026-08-18T10:12:40Z"}
  prior_hash: null                 # a new payout: nothing there before the write
  intent_hash: "sha256:9ab0..."
  canonical_hash: "sha256:9ab0..."
  target_level: usable_by_actor
  claim_level: usable_by_actor
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T10:13:05Z"
    evidence: "po-7781 status paid; canonical fields match the intent"
  witness_surface: "bank statement export (camt.053), next business-day file"
  witness_check:
    outcome: verified
    checked_by: "reconciliation job"
    at: "2026-08-19T06:30:00Z"
    evidence: "statement line: 1,250.00 EUR debit, ref INV-0042, creditor S-17; its fields hash to intent_hash"
  expires_at: "2026-08-20T06:30:00Z"
  expiry_action: ask
```

Both hashes cover the canonical fields (amount, currency, creditor, reference), normalized the same way: `intent_hash` from the payout request, `canonical_hash` from the provider's payout record, and the statement line's fields hash to the same value. Equal hashes mean the provider recorded, and the bank booked, what was sent. The provider's `verified` alone leaves `claim_level` at `visible`; the statement line, read outside the provider on the next actor's own surface, takes it to `usable_by_actor`. Hashing the payload the agent sent a second time, and calling that the destination hash, would prove only that the agent's own copy had not changed.

### An Irreversible Deletion with an Outside Witness

An agent carries out erasure request ER-0193: it purges document d-3307, a scanned contract, from a document-management app. The app keeps each document's metadata in its own database and the file itself in an S3 bucket the company runs, and a purge has no recycle bin. Step 5 classes the effect irreversible, so the target is `usable_by_actor`, and an irreversible deletion is on Step 3.5's outside-witness list: every app surface (its API, its UI, its audit log) reads the app's own metadata, so a purge that only flagged the record and left the file behind would look complete on all of them.

```yaml
completion_receipt:
  intended_effect: "purge document d-3307 for erasure request ER-0193"
  effect: removal
  next_actor: "privacy officer closing ER-0193 in the admin console"
  observer_surface: "GET /admin/documents/d-3307 (the console's read path)"
  witness_failure_domain:
    writer_path: "POST /documents/d-3307/purge (agent service token)"
    read_path: "admin API, read-only session"
    shared_dependencies: ["app metadata database"]
  write_receipt: {id: "purge-6610", returned_at: "2026-08-18T16:40:05Z"}
  prior_hash: "sha256:51ae..."     # title, owner, file checksum before the purge
  intent_hash: null                # a removal writes no fields
  canonical_hash: null             # the read returned no fields
  target_level: usable_by_actor
  claim_level: usable_by_actor
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T16:41:00Z"
    evidence: "410 Gone for d-3307"
  witness_surface: "HEAD on files/d-3307.pdf in the bucket, as an audit role the app does not use"
  witness_check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-19T02:15:00Z"
    evidence: "404 Not Found, no delete marker (bucket never versioned; role granted s3:ListBucket); at 16:39, before the purge, 200 with the checksum the console showed"
  expires_at: "2026-08-19T06:00:00Z"
  expiry_action: ask
```

The two reads answer different questions. `check` is the app's direct answer, and a 410 is positive evidence that the id is gone; but it shares the app's metadata database with the writer, so if a fault there faked the purge, every app surface would agree with it. `witness_check` reads the bucket itself, through the storage provider's API and with a role the app does not use. Had the app only flagged the record, the key would still answer 200, and no app surface could change that answer.

The witness's evidence is a 404, and it counts as a direct answer for two reasons. S3 answers a HEAD on a missing key with 404 only to a caller that holds `s3:ListBucket` on the bucket, and with 403 to any other, so for the audit role, whose policy grants it on this bucket, a 404 cannot be a refused read. And versioning has never been enabled on the bucket (`GetBucketVersioning` returns no `Status`), so the 404 cannot be a delete marker in front of an older version that still exists. A 404 from a read path without both properties would be `absent`, not `verified`. The 404 is also about this file, not a key that never held it: the same HEAD at 16:39, before the purge, answered 200 with the SHA-256 checksum the console showed before the purge, one of the fields `prior_hash` hashes (the HEAD sends `x-amz-checksum-mode: ENABLED`, without which S3 returns no checksum, and the app uploads each file with that checksum).

The app removes files in a nightly job. Until it ran, the witness still found the file the prior state records (same key, same checksum, the only one of `prior_hash`'s fields a bucket read returns): only the state before the purge, so `absent` and pending, and `claim_level` stayed at `visible` although the check already read `verified` on the officer's own surface, because the target needs both. A file still there at `expires_at` would have left the witness `absent`, and the receipt would have run its `expiry_action` and asked a human; a witness read after that still finding the same checksum is `failed`, as on the lagging replica.

## Fidelity Spot Check

A shell version of Step 4's three checks, run against a summary report and its source data:

```bash
# Example: verify a summary report against source data

# 1. Select random rows from source
shuf -n 5 input/raw.csv > /tmp/sample.csv

# 2. For each sampled row, verify it appears correctly in the output
while IFS=, read -r id name score grade; do
  grep -q "$id" output/report.html && echo "PASS: $id found in report" || echo "FAIL: $id missing from report"
done < /tmp/sample.csv

# 3. Check for fabricated IDs in the output
# Extract IDs from output, verify each exists in source
grep -oP 'id="[^"]*"' output/report.html | while read -r output_id; do
  grep -q "$output_id" input/raw.csv && echo "PASS: $output_id has source" || echo "FAIL: $output_id fabricated"
done
```

## Disagreement Report

Step 6's format, filled in for a data file that failed three of six checks:

```yaml
verification_result: FAIL
deliverable: "output/data.csv"
timestamp: "2026-03-12T10:04:32Z"
failures:
  - check: "row_count"
    expected: 500
    actual: 487
    severity: warning
    note: "13 rows dropped — investigate filter logic"
  - check: "score_range"
    expected: "[0, 100]"
    actual: "[-3, 100]"
    severity: error
    note: "3 negative scores found — data validation missing"
  - check: "column_presence"
    expected: "grade"
    actual: null
    severity: error
    note: "grade column missing from output"
passes:
  - check: "file_exists"
  - check: "checksum_stable"
  - check: "test_suite"
recommendation: >
  Re-run with input validation enabled. The score_range and column_presence
  failures suggest the transform step is not handling edge cases. Do not
  patch the output — fix the transform and re-execute from source.
```
