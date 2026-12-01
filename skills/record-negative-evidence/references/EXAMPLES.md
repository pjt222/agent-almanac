# Worked Example: One Morning of a Heartbeat Loop

Every id, channel, and timestamp below is invented. The shape is a real one: a scheduled agent that can decide not to act, two gates that can stop it, and a scheduler that knows when it was supposed to run.

## The Loop

A heartbeat agent runs every 15 minutes from cron. Each run considers the one post its configuration schedules for that slot. Two gates guard posting:

- `freshness_guard` defers the post while the digest is older than `STALE_AFTER_SEC` (36000 seconds); the next digest refresh is the recheck trigger.
- `channel_allowlist` refuses a post to any channel outside the agent's allowlist; only a changed allowlist reopens it. The gateway that enforces it logs every refusal on its own side.

Cron appends a line to a scheduler ledger before it starts the agent. That ledger is the expected-intent source: it is written by something other than the agent, before the agent can decide anything.

## The Two Ledgers

`scheduler.jsonl`, written by cron:

```jsonl
{"run_id": "run-0715", "scheduled_at": "2026-08-18T07:15:00Z"}
{"run_id": "run-0730", "scheduled_at": "2026-08-18T07:30:00Z"}
{"run_id": "run-0745", "scheduled_at": "2026-08-18T07:45:00Z"}
{"run_id": "run-0800", "scheduled_at": "2026-08-18T08:00:00Z"}
```

`records.jsonl`, written by the agent, and by the gateway when it checks a refusal:

```jsonl
{"run_id": "run-0715", "disposition": {"id": "disp-0715", "class": "deferred", "tier": "low", "candidate_action": "post digest to ops channel", "preconditions_observed": {"digest_age_sec": 41200}, "rule_that_fired": "freshness_guard", "owner": "heartbeat-operator", "recheck_trigger": "next digest refresh", "last_safe_observation": "2026-08-18T05:30:00Z", "expiry": "2026-08-19T07:00:00Z", "observer": "heartbeat-agent", "check": {"outcome": "not_checked", "checked_by": null, "at": null, "evidence": null}}}
{"run_id": "run-0730", "disposition": {"id": "disp-0730", "class": "refused", "tier": "consequential", "candidate_action": "post the handover note to the exec channel", "capability": "chat:post", "caller": "heartbeat-agent", "rule_that_fired": "channel_allowlist", "observer": "heartbeat-agent", "check": {"outcome": "not_checked", "checked_by": null, "at": null, "evidence": null}}}
{"run_id": "run-0730", "check_of": "disp-0730", "check": {"outcome": "verified", "checked_by": "chat-gateway", "at": "2026-08-18T07:30:04Z", "evidence": "gateway refusal log: channel_allowlist, exec channel, caller heartbeat-agent, 07:30:02Z"}}
{"run_id": "run-0800", "recheck": {"id": "disp-0715/recheck-1", "recheck_of": "disp-0715", "at": "2026-08-18T08:00:03Z", "preconditions_observed": {"digest_age_sec": 900}, "result": "acted", "action_receipt": "receipt-0800"}}
```

A run that simply acts writes one line carrying its receipt, `{"run_id": "...", "action_receipt": "..."}`; none of this morning's runs did. The 07:45 run has no line. Cron started the agent, and it crashed while loading its configuration, before it evaluated anything. It wrote nothing, so nothing it wrote can show the gap.

## What Each Line Tells the Next Reader

| Run | Record | Who wrote it | Check | Reads as |
|---|---|---|---|---|
| 07:15 | `deferred`, `freshness_guard` | the agent | `not_checked` | A low-tier deferral on the agent's word, owned by `heartbeat-operator`, rechecked at 08:00 |
| 07:30 | `refused`, `channel_allowlist` | the agent; the check by the gateway, appended | `verified` | A deliberate refusal, confirmed outside the agent by the gateway's log entry at 07:30:02 |
| 07:45 | none | nobody | nobody | Indistinguishable from "nothing to do" until Step 4 runs |
| 08:00 | recheck of `disp-0715`, `acted` | the agent | (the post has its own completion receipt) | The deferral is closed by an appended record; `disp-0715` itself is unchanged |

## Step 4, Runnable

The diff job reads both ledgers for one window (one file pair per window here; filter by `scheduled_at` if yours span several) and writes a `never_observed` disposition for every scheduled run that left no disposition, recheck, or action receipt (an appended check does not count, since it records an observer's look, not the run's decision). It fails closed when either ledger is missing, unreadable, or (for the scheduler) empty.

```python
#!/usr/bin/env python3
"""Write a never_observed disposition for every scheduled run with no disposition, recheck, or action receipt."""
import json
import sys
from datetime import datetime, timezone


def load_jsonl(file_name):
    with open(file_name, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


scheduler_file, records_file = sys.argv[1], sys.argv[2]
try:
    expected_runs = load_jsonl(scheduler_file)
    # A disposition, a recheck, or an action receipt records what the run decided;
    # an appended check (check_of) records an observer's look and does not count.
    recorded_ids = {entry["run_id"] for entry in load_jsonl(records_file)
                    if "disposition" in entry or "recheck" in entry or "action_receipt" in entry}
except (OSError, ValueError, KeyError) as error:
    sys.exit(f"FAIL-CLOSED: cannot read the ledgers ({error!r}); the window is unobserved")
if not expected_runs:
    sys.exit("FAIL-CLOSED: the scheduler ledger is empty; the window is unobserved, not quiet")

checked_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
try:  # build every record before printing any, so a malformed line prints nothing
    missing = [run for run in expected_runs if run["run_id"] not in recorded_ids]
    windows = [run["scheduled_at"] for run in missing]
except KeyError as error:
    sys.exit(f"FAIL-CLOSED: a scheduler line lacks {error}; the window is unobserved")
for run, window in zip(missing, windows):
    print(json.dumps({"run_id": run["run_id"], "disposition": {
        "id": f"disp-{run['run_id']}-never-observed",
        "class": "never_observed",
        "tier": "consequential",
        "candidate_action": f"the post scheduled for {run['run_id']}",
        "expected_intent_source": scheduler_file,
        "window": window,
        "owner": "heartbeat-operator",
        "observer": "never-observed-diff",
        "check": {
            "outcome": "absent",
            "checked_by": "never-observed-diff",
            "at": checked_at,
            "evidence": f"{scheduler_file} lists {run['run_id']}; {records_file} has no record for it",
        },
    }}))
```

Run against the two ledgers above, it prints one record, for `run-0745`, with `outcome: absent`: the job looked for `run-0745` in the records ledger and found nothing. On a `never_observed` record that is the finding, so the run that appends it to `records.jsonl` also alerts `heartbeat-operator` at once. If the 07:45 post later turns up after all, a check record pointing at `disp-run-0745-never-observed` is appended with `outcome: failed`; the `never_observed` record itself is never edited.

Run against an empty `scheduler.jsonl`, it exits non-zero with `FAIL-CLOSED: the scheduler ledger is empty`. A diff against an empty source would otherwise report zero gaps, which is the most reassuring possible output from the least information.
