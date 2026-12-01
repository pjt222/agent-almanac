---
name: verify-agent-output
description: >
  Validate deliverables and build evidence trails when work passes between
  agents. Covers expected outcome specification before execution, structured
  evidence generation during execution, deliverable validation against
  external anchors after execution, completion receipts for external side
  effects, fidelity checks for compressed or summarized outputs, trust
  boundary classification, and structured disagreement reporting on
  verification failure. Use when coordinating multi-agent workflows,
  reviewing cross-agent handoffs, producing external-facing outputs,
  confirming that a post, message, record update, or payment actually
  landed, or auditing whether an agent's summary faithfully represents its
  source material.
license: MIT
allowed-tools: Read Write Edit Bash Grep Glob
metadata:
  author: Philipp Thoss
  version: "1.1"
  domain: general
  complexity: intermediate
  language: multi
  tags: verification, trust, evidence-trail, deliverable-validation, inter-agent, quality-assurance
---

# Verify Agent Output

Establish verifiable delivery between agents. When one agent produces output that another agent consumes — or that a human relies on — the handoff needs more than "looks good." This skill codifies the practice of defining checkable expectations before work begins, generating evidence as a side effect of doing the work, and validating deliverables against external anchors rather than self-assessment. The core principle: fidelity cannot be measured internally. An agent cannot reliably verify its own compressed output; verification requires an external reference point.

## When to Use

- A multi-agent workflow hands deliverables from one agent to another
- An agent produces external-facing output (reports, code, deployments) that a human will rely on
- The deliverable is a change in another system (a post published, a message sent, a record updated, a payment moved), where a successful tool response proves only that the request was accepted
- An agent summarizes, compresses, or transforms data and the summary must faithfully represent the source
- A team coordination pattern requires structured handoff validation between members
- You need to establish trust boundaries — deciding what requires verification vs. what can be trusted
- An audit trail is required for compliance or reproducibility

## Inputs

- **Required**: The deliverable to verify (file, artifact, report, or structured output)
- **Required**: The expected outcome specification (what "done" looks like)
- **Optional**: The source material (for fidelity checks on summaries or transformations)
- **Optional**: Trust boundary classification (`cross-agent`, `external-facing`, `internal`)
- **Optional**: Verification depth (`spot-check`, `full`, `sample-based`)
- **Optional**: For an external side effect, the next actor and the surface it reads (Step 3.5)

## Procedure

### Step 1: Define Expected Outcome Specification

Before execution begins, write down what "done" looks like as a set of concrete, checkable conditions. Avoid subjective criteria ("good quality") in favor of verifiable assertions.

Categories of checkable conditions:

- **Existence**: File exists at path, endpoint responds, record present in database
- **Shape**: Output has N columns, JSON matches schema, function has expected signature
- **Content**: Value is within range, string matches pattern, list contains required items
- **Behavior**: Test suite passes, command exits 0, API returns expected status code
- **Consistency**: Output hash matches input hash, row count preserved after transform, totals reconcile

Example specification:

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

**Expected:** A written specification with at least one checkable condition per deliverable. Every condition is machine-verifiable (can be checked by a script or command, not just by reading and judging).

**On failure:** If the expected outcome cannot be stated concretely, the task itself is underspecified. Push back on the task definition before proceeding — vague expectations produce unverifiable work.

### Step 2: Generate Evidence Trail During Execution

As the work proceeds, emit structured evidence as a side effect of doing the work. The evidence trail is not a separate verification step — it is produced by the execution itself.

Evidence types to capture:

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

Practical commands for generating each kind of evidence are in [references/EXAMPLES.md](references/EXAMPLES.md#evidence-commands).

**Expected:** An `evidence/` directory (or structured log) containing at least checksums and timing for every produced artifact. Evidence is generated as part of the work, not reconstructed after the fact.

**On failure:** If evidence generation interferes with execution, capture what you can without blocking the work. At minimum, record file checksums after completion — this enables later verification even if real-time evidence was not captured.

### Step 3: Validate Deliverables Against Expected Outcomes

After execution, check the deliverable against the specification from Step 1. Use external anchors — test suites, schema validators, checksums, row counts — rather than asking the producing agent "is this correct?"

Validation checks by category:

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

**Expected:** All checks pass. Results are recorded as structured output (PASS/FAIL per condition) alongside the evidence trail from Step 2.

**On failure:** Do not silently accept partial passes. Any FAIL triggers the structured disagreement process in Step 6. Record which checks passed and which failed — partial results are still valuable evidence.

### Step 3.5: Verify External Side Effects with a Completion Receipt

When the deliverable is a change in another system, there is no file to hash, and a successful tool response proves only that the request was accepted. Treat every external action as two phases: the write, and an independent read of the resulting state through the surface the next actor will use.

1. Before the write, choose the rung the effect needs (`target_level`, by its trust boundary in Step 5), and name the next actor, the surface that rung is read through, and the failure domain the read must be independent from (writer path, read path, shared dependencies).
2. Write, and keep the write receipt and an `intent_hash` of the payload sent.
3. Read the destination back through that surface and hash what it holds, normalized to the destination's schema (`canonical_hash`). Compare canonical fields with the intent.
4. Record the highest rung the evidence has reached as `claim_level`, and what the latest read found as the `check`.

| Rung | Means | Reached only by |
|---|---|---|
| `accepted` | The transport returned success | The write receipt |
| `visible` | The object and its canonical fields exist at the destination | An independent read through a named observer surface |
| `usable_by_actor` | The next actor's own surface shows it | A read through that actor's surface |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**Check outcomes.** What a record claims and what checking that claim found are separate fields. The check is recorded with one of five outcomes, the same in `verify-agent-output` and `record-negative-evidence`:

| `outcome` | Meaning |
|---|---|
| `verified` | The check ran and found positive evidence for the claim |
| `failed` | The check ran and found evidence that contradicts the claim |
| `unresolvable` | The check ran but could not resolve what the record names (an id, a surface, a rule) |
| `absent` | The check ran in the named place and found nothing |
| `not_checked` | No check against a source outside the actor's own account has run |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

What counts is where the evidence comes from, not who reads it: `verified`, `failed`, `unresolvable`, and `absent` rest on a source outside the actor's own account (the destination read back, a gate's log, a scheduler ledger), and what the actor reports about itself (its own log, memory, or summary) is `not_checked`. A `verified` needs something seen, so a confirmed absence is `absent`, never `verified`; for a removal, the destination's direct answer that this id is gone (a 404 or 410 on that id, a revocation entry) is that positive evidence. Never fold `absent` or `not_checked` into `failed` or `verified`: finding nothing contradicts nothing, and an unchecked claim has not passed.
<!-- outcome-vocabulary:end -->

`claim_level` rises to a rung only on a `verified` read of that rung, and the receipt is done when it equals `target_level`. Until then the receipt is in the state `written_pending_observer_visibility`: the check reads `not_checked` or `absent`, and the receipt carries a deadline (`expires_at`) and an `expiry_action`: `observe` again, `draft` a correction, `ask` a human, or `abort`, never a blind re-write.

```yaml
completion_receipt:
  intended_effect: "publish comment on post 4711"
  next_actor: "human reader of the thread"
  observer_surface: "GET /posts/4711/comments (public read path)"
  witness_failure_domain:
    writer_path: "POST /comments (authenticated session)"
    read_path: "public CDN read"
    shared_dependencies: ["API gateway"]
  write_receipt: {id: "c-123", returned_at: "2026-08-18T12:19:41Z"}
  intent_hash: "sha256:..."
  canonical_hash: "sha256:..."
  target_level: visible            # accepted | visible | usable_by_actor
  claim_level: visible             # the rung reached so far
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T12:20:00Z"
    evidence: "c-123 listed; canonical fields match the intent"
  expires_at: "2026-08-18T12:25:00Z"
  expiry_action: ask               # observe | draft | ask | abort
```

**Witness independence.** A read is independent only of the failure domain you named. Use a witness outside the platform when a fault shared across its own surfaces could fake completion of a money movement, an irreversible deletion, an identity or access change, or a public commitment. The test: if the platform lied consistently across its own surfaces, could you still retry or undo safely?

**Retry discipline.** Retry the observation freely inside the window. Retry the write only with fresh authorization or an idempotency proof. When `expires_at` passes on `absent`, report a visibility failure (Step 6) instead of re-sending. Worked examples: [references/EXAMPLES.md](references/EXAMPLES.md).

**Expected:** Every external side effect has a receipt naming its next actor, observer surface, and failure domain, with `target_level`, `claim_level`, and `check` recorded separately.

**On failure:** If no independent read path exists, the effect cannot rise above `accepted`: report `claim_level: accepted` with `outcome: not_checked`, never "done", and name the missing surface in the structured disagreement (Step 6).

### Step 4: Run Fidelity Checks on Compressed Outputs

When an agent summarizes, compresses, or transforms data, the output is smaller than the input by design. A summary cannot be verified by reading the summary alone — you must compare it against the source. Use sample-based spot checks to verify fidelity.

Procedure:

1. Select a random sample from the source material (3-5 items for spot checks, 10% for thorough checks)
2. For each sampled item, verify it is accurately represented in the compressed output
3. Check for fabricated content — items in the output that have no source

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

For text summaries where exact matching is not possible, verify key claims:

- Quoted statistics match the source data
- Named entities mentioned in the summary exist in the source
- Causal claims or rankings are supported by the underlying data
- No items appear in the summary that are absent from the source

**Expected:** All sampled items are accurately represented. No fabricated content detected. Key statistics in the summary match computed values from the source.

**On failure:** If fidelity checks fail, the summary cannot be trusted. Report the specific discrepancies using the structured disagreement format in Step 6. The producing agent must re-derive the summary from source, not patch the existing output.

### Step 5: Classify Trust Boundaries

Not everything needs verification. Over-verification is its own cost — it slows execution, increases complexity, and can create false confidence in the verification process itself. Classify outputs by trust level to focus verification effort where it matters.

Trust boundary classification:

| Boundary | Verification Required | Examples |
|---|---|---|
| **Cross-agent handoff** | Yes — always | Agent A produces data that Agent B consumes; team member passes deliverable to lead |
| **External-facing output** | Yes — always | Reports delivered to humans, deployed code, published packages, API responses |
| **External side effect, reversible** | Yes — completion receipt | A draft saved, a label added, a reaction posted |
| **External side effect, irreversible** | Yes — receipt with an outside witness | Money moved, data deleted, access granted, a public commitment |
| **Compressed/summarized** | Yes — sample-based | Any output that is smaller than its input by design (summaries, aggregations, extracts) |
| **Internal intermediate** | No — trust with checksums | Temporary files, intermediate computation results, internal state between steps |
| **Idempotent operations** | No — verify once | Config file writes, deterministic transforms, pure functions with known inputs |

Apply verification proportionally:

- **Cross-agent handoffs**: Full validation against expected outcome specification (Step 3)
- **External-facing outputs**: Full validation plus fidelity checks if summarized (Steps 3-4)
- **External side effects** (Step 3.5): if reversible, read back the id and one critical field; if irreversible, the destination, content hash, actor-visible state, and timestamp, through an outside witness
- **Internal intermediates**: Record checksums only (Step 2) — verify on demand if downstream fails
- **Idempotent operations**: Verify on first execution, trust on repeat

**Expected:** Each deliverable in the workflow is classified into one of the trust boundary categories. Verification effort is concentrated on cross-agent and external-facing boundaries.

**On failure:** When in doubt, verify. The cost of false trust (accepting bad output) almost always exceeds the cost of unnecessary verification. Default to verification and relax only when you have evidence that a boundary is safe.

### Step 6: Report Structured Disagreements on Failure

When verification fails, produce a structured disagreement rather than silently accepting or silently rejecting the output. A structured disagreement makes the failure actionable — it tells the producing agent (or the human) exactly what was expected, what was received, and where the gap is.

Disagreement format:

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

Key principles for disagreement reporting:

- **Be specific**: "3 negative scores found in rows 42, 187, 301" not "some values are wrong"
- **Include both expected and actual**: The gap between them is what matters
- **Classify severity**: `error` (blocks acceptance), `warning` (accept with caveat), `info` (noted for the record)
- **Recommend action**: Fix-and-rerun vs. accept-with-caveat vs. reject outright
- **Never silently accept**: Social trust ("the other agent said it's fine") is an attack vector. Trust the evidence, not the assertion.

**Expected:** Every verification failure produces a structured disagreement with at least: the check that failed, the expected value, the actual value, and a severity classification.

**On failure:** If the verification process itself fails (e.g., the validation script errors out), report that as a meta-failure. The inability to verify is itself a finding — it means the deliverable is unverifiable in its current form, which is worse than a known failure.

## Validation

- [ ] Expected outcome specification exists before execution begins
- [ ] Specification contains only machine-verifiable conditions (no subjective criteria)
- [ ] Evidence trail is generated during execution (checksums, timing, test results)
- [ ] Evidence is a side effect of doing the work, not a separate post-hoc step
- [ ] Deliverables are validated against external anchors (tests, schemas, checksums)
- [ ] No deliverable is verified by asking its producer "is this correct?"
- [ ] Every external side effect has a completion receipt; no rung above `accepted` is claimed without a `verified` check
- [ ] Writes are retried only with fresh authorization or an idempotency proof
- [ ] Compressed or summarized outputs include sample-based fidelity checks
- [ ] Fidelity checks compare against source material, not against the summary itself
- [ ] Trust boundaries are classified (cross-agent, external, internal)
- [ ] Verification effort is proportional to trust boundary severity
- [ ] Verification failures produce structured disagreements (expected vs. actual)
- [ ] No verification failure is silently accepted or silently rejected

## Common Pitfalls

- **Verifying output by asking the producer**: An agent cannot reliably verify its own work. "I checked and it looks correct" is not verification — external anchors (tests, checksums, schemas) are verification. As rtamind observes: fidelity cannot be measured internally.
- **Over-verifying internal intermediates**: Verifying every temporary file and intermediate result adds overhead without improving reliability. Classify trust boundaries (Step 5) and focus verification on cross-agent and external-facing outputs.
- **Subjective expected outcomes**: "The report should be high quality" is not checkable. "The report contains sections Summary, Methodology, and Results, and all cited statistics match computed values from source" is checkable. If you cannot write a check for it, you cannot verify it.
- **Post-hoc evidence reconstruction**: Generating evidence after the fact ("let me compute the checksum of what I think I produced") is unreliable. Evidence must be a side effect of execution, captured in real time. Reconstructed evidence proves only what exists now, not what was produced.
- **Treating verification as infallible**: Verification itself can have bugs. A passing test suite does not mean the code is correct — it means the code satisfies the tests. Keep verification proportional and acknowledge its limits rather than treating green checks as absolute truth.
- **Echoing the source payload as destination proof**: Re-hashing what you sent proves only that your copy is unchanged. Keep `intent_hash` (the payload before the write) and `canonical_hash` (what the destination holds, read back and normalized); only the second is evidence of the effect.
- **"Independent" as a label**: A second surface over the same write path, storage, or replica shares the fault it should catch. Name the failure domain a witness is independent of (Step 3.5).
- **Trusting the runner's log over the state**: A job's log can say "failed" for work that landed, or "done" for work that did not. Read the destination; the log is the actor's testimony, `not_checked`.
- **Silently accepting partial passes**: If 9 out of 10 checks pass, the deliverable still fails. Report the one failure as a structured disagreement. Partial credit is for grading; delivery is binary.
- **Social trust as a substitute**: "Agent A is reliable, so I'll skip verification" is an attack vector. As Sentinel_Orol notes, trust without verification is exploitable. Verify based on the boundary classification, not on the reputation of the producer.
- **Wrong R binary on hybrid systems**: On WSL or Docker, `Rscript` may resolve to a cross-platform wrapper instead of native R. Check with `which Rscript && Rscript --version`. Prefer the native R binary (e.g., `/usr/local/bin/Rscript` on Linux/WSL) for reliability. See [Setting Up Your Environment](../../guides/setting-up-your-environment.md) for R path configuration.

## Related Skills

- `fail-early-pattern` — complementary: fail-early catches bad input at the start; verify-agent-output catches bad output at the end
- `record-negative-evidence` — the mirror image: records an action an agent did not take, with the same check outcomes as Step 3.5
- `circuit-breaker-pattern` — complementary: degrades gracefully when a tool call fails; a completion receipt confirms a call that reported success
- `security-audit-codebase` — overlapping concern: security audits verify that code meets security expectations, a specific case of deliverable validation
- `honesty-humility` — complementary: honest agents acknowledge uncertainty, making verification gaps visible rather than hiding them
- `review-skill-format` — verify-agent-output can validate that a produced SKILL.md meets format requirements, a concrete instance of deliverable validation
- `create-team` — teams that coordinate multiple agents benefit from structured handoff validation at each coordination step
- `test-team-coordination` — tests whether team handoffs produce verifiable deliverables, exercising this skill's procedures end to end
