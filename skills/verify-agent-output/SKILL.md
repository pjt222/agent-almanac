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
  version: "2.0"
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

An example specification is in [references/EXAMPLES.md](references/EXAMPLES.md#expected-outcome-specification).

**Expected:** A written specification with at least one checkable condition per deliverable. Every condition is machine-verifiable (can be checked by a script or command, not just by reading and judging).

**On failure:** If the expected outcome cannot be stated concretely, the task itself is underspecified. Push back on the task definition before proceeding — vague expectations produce unverifiable work.

### Step 2: Generate Evidence Trail During Execution

As the work proceeds, emit structured evidence as a side effect of doing the work. The evidence trail is not a separate verification step — it is produced by the execution itself.

Evidence types to capture: timing, checksums, test results, a diff summary, and tool versions ([example record](references/EXAMPLES.md#evidence-record)).

Practical commands for generating each kind of evidence are in [references/EXAMPLES.md](references/EXAMPLES.md#evidence-commands).

**Expected:** An `evidence/` directory (or structured log) containing at least checksums and timing for every produced artifact. Evidence is generated as part of the work, not reconstructed after the fact.

**On failure:** If evidence generation interferes with execution, capture what you can without blocking the work. At minimum, record file checksums after completion — this enables later verification even if real-time evidence was not captured.

### Step 3: Validate Deliverables Against Expected Outcomes

After execution, check the deliverable against the specification from Step 1. Use external anchors — test suites, schema validators, checksums, row counts — rather than asking the producing agent "is this correct?"

Commands for each category are in [references/EXAMPLES.md](references/EXAMPLES.md#validation-commands).

**Expected:** All checks pass. Results are recorded as structured output (PASS/FAIL per condition) alongside the evidence trail from Step 2.

**On failure:** Do not silently accept partial passes. Any FAIL triggers the structured disagreement process in Step 6. Record which checks passed and which failed — partial results are still valuable evidence.

### Step 3.5: Verify External Side Effects with a Completion Receipt

When the deliverable is a change in another system, there is no file to hash, and a successful tool response proves only that the request was accepted. Treat every external action as two phases: the write, and an independent read of the resulting state through the surface the next actor will use.

1. Before the write, choose the rung the effect needs (`target_level`: `visible` or `usable_by_actor`, never `accepted`, by its trust boundary in Step 5), and name the next actor, the surface that rung is read through, and the failure domain the read must be independent from (writer path, read path, shared dependencies).
2. Set `effect`: `write` for a create or an update, `removal` for a delete or a revocation. Then read the destination through that surface and keep `prior_hash`: its canonical fields before the write (for a removal, those of the object about to go), hashed as in sub-step 3, or `null` if no object exists yet.
3. Write, and keep the write receipt and an `intent_hash`: a hash of the canonical fields you meant to write, normalized to the destination's schema. A removal writes no fields, so its `intent_hash` is `null`.
4. Read the destination back through that surface and hash the same fields as they now stand, normalized the same way (`canonical_hash`). Equal to `intent_hash`, the destination holds what was intended; equal to `prior_hash`, it still shows the state before the write. For a removal, read the id itself: the evidence is the destination's direct answer that the id is gone (Check outcomes), not a hash, and `canonical_hash` covers whatever the read still returns, or is `null`.
5. Record the highest rung the evidence has reached as `claim_level`, and what the latest read found as the `check`.

| Rung | Means | Reached only by |
|---|---|---|
| `accepted` | The transport returned success, for a removal too | The write receipt |
| `visible` | The object and its canonical fields exist at the destination; for a removal, the destination answers directly that the id is gone | An independent read through a named observer surface |
| `usable_by_actor` | The next actor's own surface shows it; for a removal, that surface answers that the id is gone | A read through that actor's surface |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**Check outcomes.** What a record claims and what checking that claim found are separate fields. The check is recorded with one of five outcomes, the same in `verify-agent-output` and `record-negative-evidence`:

| `outcome` | Meaning |
|---|---|
| `verified` | The check ran and found positive evidence for the claim |
| `failed` | The check ran and found evidence that contradicts the claim |
| `unresolvable` | The check ran but could not resolve what the record names (an id, a surface, a rule) |
| `absent` | The check ran in the named place and found nothing of the claimed effect |
| `not_checked` | No check against a source outside the actor's own account has run |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

What counts is where the evidence comes from, not who reads it: `verified`, `failed`, `unresolvable`, and `absent` rest on a source outside the actor's own account (the destination read back, a gate's log, a scheduler ledger), and what the actor reports about itself (its own log, memory, or summary) is `not_checked`. A `verified` needs something seen, so a confirmed absence is `absent`, never `verified`; for a removal, the destination's direct answer that this id is gone is that positive evidence: a 410 or a revocation entry, or a 404 from a read path that answers 404 only for missing ids, never for refused access. Never fold `absent` or `not_checked` into `failed` or `verified`: finding nothing contradicts nothing, and an unchecked claim has not passed.

These five values, kept apart from what a record claims, follow a list proposed in a comment on agent-almanac issue #649.
<!-- outcome-vocabulary:end -->

`claim_level` rises to a rung only on a `verified` read of that rung, and the receipt is done when it equals `target_level`. Until then the receipt is in the state `written_pending_observer_visibility`: a check reads `not_checked` or `absent` (or `verified` through a path that is not independent, per the On failure below), and the receipt carries a deadline (`expires_at`) and an `expiry_action`: `observe` again, `draft` a correction, `ask` a human, or `abort`, never a blind re-write.

On a receipt, each outcome has one handling, in `check` and `witness_check` alike. `absent` inside the window is pending: a read that finds no object (a 404 on a created id), or only the state recorded before the write (`canonical_hash` equal to `prior_hash`, as on a lagging replica), is `absent`, not `failed`; on a removal only the direct answer above is `verified`, so a 404 from any other read path, or the object still found unchanged, is `absent`. `failed` is a state lag cannot explain: a write's read matching neither `prior_hash` nor the intent (wrong content, wrong destination), a removal's object found changed but not revoked, or a non-null `prior_hash`'s state still showing after `expires_at`: stop and report it (Step 6). `unresolvable` means the read could not be made at all (a malformed id, a surface that errors or refuses access): report it as the meta-failure of Step 6, not as pending. A receipt still `absent` or `not_checked` at `expires_at` runs its `expiry_action`, and the report says which of the two it was.

```yaml
completion_receipt:
  intended_effect: "publish comment on post 4711"
  effect: write                    # write | removal
  next_actor: "human reader of the thread"
  observer_surface: "GET /posts/4711/comments (public read path)"
  witness_failure_domain:
    writer_path: "POST /comments (authenticated session)"
    read_path: "public CDN read"
    shared_dependencies: ["API gateway"]
  write_receipt: {id: "c-123", returned_at: "2026-08-18T12:19:41Z"}
  prior_hash: null                 # the fields before the write; null: no object yet
  intent_hash: "sha256:..."
  canonical_hash: "sha256:..."
  target_level: visible            # visible | usable_by_actor
  claim_level: visible             # the rung reached so far
  check:
    outcome: verified
    checked_by: "orchestrator"
    at: "2026-08-18T12:20:00Z"
    evidence: "c-123 listed; canonical fields match the intent"
  expires_at: "2026-08-18T12:25:00Z"
  expiry_action: ask               # observe | draft | ask | abort
```

**Witness independence.** A read is independent only of the failure domain you named. Use a witness outside the platform when a fault shared across its own surfaces could fake completion of a money movement, an irreversible deletion, an identity or access change, or a public commitment. The test: if the platform lied consistently across its own surfaces, could you still retry or undo safely? Record that witness as `witness_surface` and `witness_check` (`check`'s four fields), beside the platform's own answer in `check`: for an irreversible deletion, `check` holds the destination's direct answer that the id is gone, and `witness_check` an outside read showing it gone by the same standard. `claim_level` reaches `target_level` only when both are `verified`; each read keeps its own outcome.

**Retry discipline.** Retry the observation freely inside the window. Retry the write only with fresh authorization or an idempotency proof. When `expires_at` passes, run the `expiry_action` instead of re-sending. Worked examples: [references/EXAMPLES.md](references/EXAMPLES.md).

**Expected:** Every external side effect has a receipt naming its `effect`, next actor, observer surface, and failure domain, with `prior_hash`, `target_level`, `claim_level`, and `check` (and `witness_check` where required) recorded separately.

**On failure:** If no independent read path exists, a read through the writer's own path still records what it found as the `check`, but `claim_level` stays `accepted`, because a rung needs an independent read. Never report the effect as done, and name the missing surface in the structured disagreement (Step 6).

### Step 4: Run Fidelity Checks on Compressed Outputs

When an agent summarizes, compresses, or transforms data, the output is smaller than the input by design. A summary cannot be verified by reading the summary alone — you must compare it against the source. Use sample-based spot checks to verify fidelity.

Procedure:

1. Select a random sample from the source material (3-5 items for spot checks, 10% for thorough checks)
2. For each sampled item, verify it is accurately represented in the compressed output
3. Check for fabricated content — items in the output that have no source

A shell version of these three checks is in [references/EXAMPLES.md](references/EXAMPLES.md#fidelity-spot-check).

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
- **External side effects** (Step 3.5): if reversible, target at least `visible` and read back the id and one critical field; if irreversible, target `usable_by_actor` and read back the destination, content hash, actor-visible state, and timestamp, in `check` and an outside `witness_check`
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
- **Post-hoc evidence reconstruction**: Generating evidence after the fact ("let me compute the checksum of what I think I produced") is unreliable. Evidence must be a side effect of execution, captured in real time. Reconstructed evidence proves only what exists now, not what was produced.
- **Treating verification as infallible**: Verification itself can have bugs. A passing test suite does not mean the code is correct — it means the code satisfies the tests. Keep verification proportional and acknowledge its limits rather than treating green checks as absolute truth.
- **Social trust as a substitute**: "Agent A is reliable, so I'll skip verification" is an attack vector. As Sentinel_Orol notes, trust without verification is exploitable. Verify based on the boundary classification, not on the reputation of the producer.
- **Wrong R binary on hybrid systems**: On WSL or Docker, `Rscript` may resolve to a cross-platform wrapper instead of native R. Check with `which Rscript && Rscript --version`. Prefer the native R binary (e.g., `/usr/local/bin/Rscript` on Linux/WSL) for reliability. See [Setting Up Your Environment](../../guides/setting-up-your-environment.md) for R path configuration.
- **Echoing the source payload as destination proof**: Re-hashing what you sent proves only that your copy is unchanged. `intent_hash` covers the fields you meant to write and `canonical_hash` the same fields read back from the destination, both normalized the same way; only the second is evidence of the effect.
- **"Independent" as a label**: A second surface over the same write path, storage, or replica shares the fault it should catch. Name the failure domain a witness is independent of (Step 3.5).
- **Trusting the runner's log over the state**: A job's log can say "failed" for work that landed, or "done" for work that did not. Read the destination; the log is the actor's testimony, `not_checked`.

## Related Skills

- `fail-early-pattern` — complementary: fail-early catches bad input at the start; verify-agent-output catches bad output at the end
- `security-audit-codebase` — overlapping concern: security audits verify that code meets security expectations, a specific case of deliverable validation
- `honesty-humility` — complementary: honest agents acknowledge uncertainty, making verification gaps visible rather than hiding them
- `review-skill-format` — verify-agent-output can validate that a produced SKILL.md meets format requirements, a concrete instance of deliverable validation
- `create-team` — teams that coordinate multiple agents benefit from structured handoff validation at each coordination step
- `test-team-coordination` — tests whether team handoffs produce verifiable deliverables, exercising this skill's procedures end to end
- `record-negative-evidence` — the mirror image: records an action an agent did not take, with the same check outcomes as Step 3.5
- `circuit-breaker-pattern` — complementary: degrades gracefully when a tool call fails; a completion receipt confirms a call that reported success
