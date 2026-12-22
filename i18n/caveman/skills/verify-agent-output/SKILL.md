---
name: verify-agent-output
locale: caveman
source_locale: en
source_commit: 883abb8d6
fence_basis_commit: 883abb8d6
translator: "Julius Brussee homage — caveman"
translation_date: "2026-12-22"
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
  version: "2.1"
  domain: general
  complexity: intermediate
  language: multi
  tags: verification, trust, evidence-trail, deliverable-validation, inter-agent, quality-assurance
---

# Verify Agent Output

Establish verifiable delivery between agents. When one agent produces output another agent consumes — or human relies on — handoff needs more than "looks good." Skill codifies practice of defining checkable expectations before work begins, generating evidence as side effect of doing work, and validating deliverables against external anchors rather than self-assessment. Core principle: fidelity cannot be measured internally. Agent cannot reliably verify own compressed output. Verification needs external reference point.

## When Use

- Multi-agent workflow hands deliverables from one agent to another
- Agent produces external-facing output (reports, code, deployments) human will rely on
- Deliverable is change in another system (post published, message sent, record updated, payment moved), where successful tool response proves only that request was accepted
- Agent summarizes, compresses, or transforms data and summary must faithfully represent source
- Team coordination pattern needs structured handoff validation between members
- Need to establish trust boundaries — deciding what needs verification vs. what can be trusted
- Audit trail required for compliance or reproducibility

## Inputs

- **Required**: Deliverable to verify (file, artifact, report, or structured output)
- **Required**: Expected outcome specification (what "done" looks like)
- **Optional**: Source material (for fidelity checks on summaries or transformations)
- **Optional**: Trust boundary classification (`cross-agent`, `external-facing`, `internal`)
- **Optional**: Verification depth (`spot-check`, `full`, `sample-based`)
- **Optional**: For external side effect, next actor and surface it reads (Step 3.5)

## Steps

### Step 1: Define Expected Outcome Specification

Before execution begins, write down what "done" looks like as set of concrete, checkable conditions. Avoid subjective criteria ("good quality"). Favor verifiable assertions.

Categories of checkable conditions:

- **Existence**: File exists at path, endpoint responds, record present in database
- **Shape**: Output has N columns, JSON matches schema, function has expected signature
- **Content**: Value within range, string matches pattern, list contains required items
- **Behavior**: Test suite passes, command exits 0, API returns expected status code
- **Consistency**: Output hash matches input hash, row count preserved after transform, totals reconcile

Example specification in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification).

**Got:** Written specification with at least one checkable condition per deliverable. Every condition machine-verifiable (can be checked by script or command, not only by reading and judging).

**If err:** Expected outcome cannot be stated concretely? Task itself underspecified. Push back on task definition before proceeding — vague expectations produce unverifiable work.

### Step 2: Generate Evidence Trail During Execution

As work proceeds, emit structured evidence as side effect of doing work. Evidence trail not separate verification step — produced by execution itself.

Evidence types to capture: timing, checksums, test results, diff summary, and tool versions ([example record](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)).

Practical commands for generating each kind of evidence in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands).

**Got:** `evidence/` directory (or structured log) containing at least checksums and timing for every produced artifact. Evidence generated as part of work, not reconstructed after fact.

**If err:** Evidence generation interferes with execution? Capture what you can without blocking work. At minimum, record file checksums after completion — enables later verification even if real-time evidence not captured.

### Step 3: Validate Deliverables Against Expected Outcomes

After execution, check deliverable against specification from Step 1. Use external anchors — test suites, schema validators, checksums, row counts — rather than asking producing agent "is this correct?"

Commands for each category in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands).

**Got:** All checks pass. Results recorded as structured output (PASS/FAIL per condition) alongside evidence trail from Step 2.

**If err:** Don't silently accept partial passes. Any FAIL triggers structured disagreement process in Step 6. Record which checks passed and which failed — partial results still valuable evidence.

### Step 3.5: Verify External Side Effects with Completion Receipt

When deliverable is change in another system, no file exists to hash, and successful tool response proves only that request was accepted. Treat every external action as two phases: write, and independent read of resulting state through surface that next actor will use.

1. Before write, choose rung that effect needs (`target_level`: `visible` or `usable_by_actor`, never `accepted`, by its trust boundary in Step 5). Name next actor, surface that rung is read through, and failure domain that read must be independent from (writer path, read path, shared dependencies).
2. Set `effect`: `write` for create or update, `removal` for delete or revocation. Then read destination through that surface and keep `prior_hash`: its canonical fields before write (for removal, those of object about to go), hashed as in sub-step 3, or `null` if no object exists yet.
3. Write. Keep write receipt and `intent_hash`: hash of canonical fields you meant to write, normalized to destination's schema. Removal writes no fields, so its `intent_hash` is `null`.
4. Read destination back through that surface and hash same fields as they now stand, normalized same way (`canonical_hash`). Equal to `intent_hash`: destination holds what was intended. Equal to `prior_hash`: destination still shows state before write. For removal, read id itself: evidence is destination's direct answer that id is gone (Check outcomes), not hash, and `canonical_hash` covers whatever read still returns, or is `null`.
5. Record highest rung that evidence has reached as `claim_level`, and what latest read found as `check`.

| Rung | Means | Reached only by |
|---|---|---|
| `accepted` | Transport returned success, for removal too | Write receipt |
| `visible` | Object and its canonical fields exist at destination; for removal, destination answers directly that id is gone | Independent read through named observer surface |
| `usable_by_actor` | Next actor's own surface shows it; for removal, that surface answers that id is gone | Read through that actor's surface |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**Check outcomes.** What record claims and what checking that claim found are separate fields. Check is recorded with one of five outcomes, same in `verify-agent-output` and `record-negative-evidence`:

| `outcome` | Meaning |
|---|---|
| `verified` | Check ran and found positive evidence for claim |
| `failed` | Check ran and found evidence that contradicts claim |
| `unresolvable` | Check ran but could not resolve what the record names (id, surface, rule) |
| `absent` | Check ran in named place and found nothing of claimed effect |
| `not_checked` | No check against source outside actor's own account has run |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

What counts is where evidence comes from, not who reads it. `verified`, `failed`, `unresolvable`, and `absent` rest on source outside actor's own account (destination read back, gate's log, scheduler ledger). What actor reports about itself (own log, memory, or summary) is `not_checked`. `verified` needs something seen, so confirmed absence is `absent`, never `verified`. For removal, destination's direct answer that this id is gone is that positive evidence: 410 or revocation entry, or 404 from read path that answers 404 only for missing ids, never for refused access. Never fold `absent` or `not_checked` into `failed` or `verified`: finding nothing contradicts nothing, and unchecked claim has not passed.

These five values, kept apart from what record claims, follow list proposed in comment on agent-almanac issue #649.
<!-- outcome-vocabulary:end -->

`claim_level` rises to rung only on `verified` read of that rung. Receipt is done when that level equals `target_level`. Until then receipt is in state `written_pending_observer_visibility`: a check reads `not_checked` or `absent` (or `verified` through path that is not independent, per "If err" below), and receipt carries deadline (`expires_at`) and `expiry_action`: `observe` again, `draft` correction, `ask` human, or `abort`, never blind re-write.

On a receipt, each outcome has one handling, in `check` and `witness_check` alike. `absent` inside window is pending: any read that finds no object (404 on created id), or only state recorded before write (`canonical_hash` equal to `prior_hash`, as on lagging replica), is `absent`, not `failed`. On removal only direct answer above is `verified`, so 404 from any other read path, or object still found unchanged, is `absent`. `failed` is state that lag cannot explain: after create or update, any read matching neither `prior_hash` nor intent (wrong content, wrong destination); removal's object found changed but not revoked; or state of non-null `prior_hash` still showing after `expires_at`. In all three cases, stop and report it (Step 6). `unresolvable` means read could not be made at all (malformed id, or surface that errors or refuses access): report it as meta-failure of Step 6, not as pending. Receipt still `absent` or `not_checked` at `expires_at` runs its `expiry_action`, and report says which of the two it was.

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

**Witness independence.** A read is independent only of failure domain you named. Use witness outside platform when fault shared across platform's own surfaces could fake completion of money movement, irreversible deletion, identity or access change, or public commitment. Test: if platform lied consistently across its own surfaces, could you still retry or undo safely? Record that witness as `witness_surface` and `witness_check` (`check`'s four fields), beside platform's own answer in `check`: for irreversible deletion, `check` holds destination's direct answer that id is gone, and `witness_check` holds outside read showing it gone by same standard. `claim_level` reaches `target_level` only when both are `verified`; each read keeps its own outcome.

**Retry discipline.** Retry observation freely inside window. Retry write only with fresh authorization or idempotency proof. When `expires_at` passes, run `expiry_action` instead of re-sending. Worked examples: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md).

**Got:** Every external side effect has receipt naming its `effect`, next actor, observer surface, and failure domain, with `prior_hash`, `target_level`, `claim_level`, and `check` (and `witness_check` where required) recorded separately.

**If err:** No independent read path exists? A read through writer's own path still records what it found as `check`, but `claim_level` stays `accepted`, because any higher rung needs independent read. Never report effect as done. Name missing surface in structured disagreement (Step 6).

### Step 4: Run Fidelity Checks on Compressed Outputs

When agent summarizes, compresses, or transforms data, output smaller than input by design. Summary cannot be verified by reading summary alone — must compare against source. Use sample-based spot checks to verify fidelity.

Procedure:

1. Select random sample from source material (3-5 items for spot checks, 10% for thorough checks)
2. For each sampled item, verify it is accurately represented in compressed output
3. Check for fabricated content — items in output with no source

Shell version of these three checks in [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check).

For text summaries where exact matching not possible, verify key claims:

- Quoted statistics match source data
- Named entities mentioned in summary exist in source
- Causal claims or rankings supported by underlying data
- No items appear in summary that are absent from source

**Got:** All sampled items accurately represented. No fabricated content detected. Key statistics in summary match computed values from source.

**If err:** Fidelity checks fail? Summary cannot be trusted. Report specific discrepancies using structured disagreement format in Step 6. Producing agent must re-derive summary from source, not patch existing output.

### Step 5: Classify Trust Boundaries

Not everything needs verification. Over-verification is its own cost — slows execution, increases complexity, can create false confidence in verification process itself. Classify outputs by trust level to focus verification effort where it matters.

Trust boundary classification:

| Boundary | Verification Required | Examples |
|---|---|---|
| **Cross-agent handoff** | Yes — always | Agent A produces data Agent B consumes; team member passes deliverable to lead |
| **External-facing output** | Yes — always | Reports delivered to humans, deployed code, published packages, API responses |
| **External side effect, reversible** | Yes — completion receipt | Draft saved, label added, reaction posted |
| **External side effect, irreversible** | Yes — receipt with outside witness | Money moved, data deleted, access granted, public commitment |
| **Compressed/summarized** | Yes — sample-based | Any output smaller than its input by design (summaries, aggregations, extracts) |
| **Internal intermediate** | No — trust, but record checksums | Temporary files, intermediate computation results, internal state between steps |
| **Idempotent operations** | No — verify once | Config file writes, deterministic transforms, pure functions with known inputs |

Apply verification proportionally:

- **Cross-agent handoffs**: Full validation against expected outcome specification (Step 3)
- **External-facing outputs**: Full validation plus fidelity checks if summarized (Steps 3-4)
- **External side effects** (Step 3.5): If reversible, target at least `visible` and read back id and one critical field. If irreversible, target `usable_by_actor` and read back destination, content hash, actor-visible state, and timestamp, in `check` and in outside `witness_check`
- **Internal intermediates**: Record checksums only (Step 2) — verify on demand if downstream fails
- **Idempotent operations**: Verify on first execution. Trust on repeat

**Got:** Each deliverable in workflow classified into one of trust boundary categories. Verification effort concentrated on cross-agent and external-facing boundaries.

**If err:** When in doubt, verify. Cost of false trust (accepting bad output) almost always exceeds cost of unnecessary verification. Default to verification. Relax only when you have evidence that boundary is safe.

### Step 6: Report Structured Disagreements on Failure

When verification fails, produce structured disagreement rather than silently accepting or silently rejecting output. Structured disagreement makes failure actionable — tells producing agent (or human) exactly what was expected, what was received, and where gap is.

Open report with `verification_result: FAIL`, `deliverable` and `timestamp`. Under `failures`, record each failed `check` with its `expected` and `actual` values, `severity` and `note`. List checks that passed under `passes`. End with `recommendation` ([example report](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)).

Key principles for disagreement reporting:

- **Be specific**: "3 negative scores found in rows 42, 187, 301" not "some values are wrong"
- **Include both expected and actual**: Gap between them is what matters
- **Classify severity**: `error` (blocks acceptance), `warning` (accept with caveat), `info` (noted for record)
- **Recommend action**: Fix-and-rerun vs. accept-with-caveat vs. reject outright
- **Never silently accept**: Social trust ("the other agent said it's fine") is attack vector. Trust evidence, not assertion.

**Got:** Every verification failure produces structured disagreement with at least: check that failed, expected value, actual value, and severity classification.

**If err:** Verification process itself fails (e.g., validation script errors out)? Report as meta-failure. Inability to verify is itself finding — means deliverable unverifiable in current form, worse than known failure.

## Check

- [ ] Expected outcome specification exists before execution begins
- [ ] Specification contains only machine-verifiable conditions (no subjective criteria)
- [ ] Evidence trail generated during execution (checksums, timing, test results)
- [ ] Evidence is side effect of doing work, not separate post-hoc step
- [ ] Deliverables validated against external anchors (tests, schemas, checksums)
- [ ] No deliverable verified by asking its producer "is this correct?"
- [ ] Every external side effect has completion receipt; no rung above `accepted` claimed without `verified` check
- [ ] Writes retried only with fresh authorization or idempotency proof
- [ ] Compressed or summarized outputs include sample-based fidelity checks
- [ ] Fidelity checks compare against source material, not against summary itself
- [ ] Trust boundaries classified (cross-agent, external, internal)
- [ ] Verification effort proportional to trust boundary severity
- [ ] Verification failures produce structured disagreements (expected vs. actual)
- [ ] No verification failure silently accepted or silently rejected

## Pitfalls

- **Verify output by asking producer**: Agent cannot reliably verify own work. "I checked and it looks correct" not verification — external anchors (tests, checksums, schemas) are verification. As rtamind observes: fidelity cannot be measured internally.
- **Post-hoc evidence reconstruction**: Generating evidence after fact ("let me compute the checksum of what I think I produced") unreliable. Evidence must be side effect of execution, captured in real time. Reconstructed evidence proves only what exists now, not what was produced.
- **Treat verification as infallible**: Verification itself can have bugs. Passing test suite doesn't mean code correct — means code satisfies tests. Keep verification proportional. Acknowledge its limits rather than treating green checks as absolute truth.
- **Social trust as substitute**: "Agent A is reliable, so I'll skip verification" is attack vector. As Sentinel_Orol notes, trust without verification is exploitable. Verify based on boundary classification, not on reputation of producer.
- **Wrong R binary on hybrid systems**: On WSL or Docker, `Rscript` may resolve to cross-platform wrapper instead of native R. Check with `which Rscript && Rscript --version`. Prefer native R binary (e.g., `/usr/local/bin/Rscript` on Linux/WSL) for reliability. See [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md) for R path configuration.
- **Echo source payload as destination proof**: Re-hashing what you sent proves only that your copy is unchanged. `intent_hash` covers fields you meant to write, `canonical_hash` covers same fields read back from destination, both normalized same way. Only second is evidence of effect.
- **"Independent" as label**: Second surface over same write path, storage, or replica shares fault it should catch. Name failure domain that witness is independent of (Step 3.5).
- **Trust runner's log over state**: Job's log can say "failed" for work that landed, or "done" for work that did not. Read destination. Log is actor's testimony, `not_checked`.

## See Also

- `fail-early-pattern` — complementary: fail-early catches bad input at start; verify-agent-output catches bad output at end
- `security-audit-codebase` — overlapping concern: security audits verify code meets security expectations, specific case of deliverable validation
- `honesty-humility` — complementary: honest agents acknowledge uncertainty, making verification gaps visible rather than hiding them
- `review-skill-format` — verify-agent-output can validate produced SKILL.md meets format requirements, concrete instance of deliverable validation
- `create-team` — teams coordinating multiple agents benefit from structured handoff validation at each coordination step
- `test-team-coordination` — tests whether team handoffs produce verifiable deliverables, exercising this skill's procedures end to end
- `record-negative-evidence` — mirror image: records action agent did not take, with same check outcomes as Step 3.5
- `circuit-breaker-pattern` — complementary: degrades gracefully when tool call fails; completion receipt confirms call that reported success
