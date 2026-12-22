---
name: verify-agent-output
locale: caveman-ultra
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

Establish verifiable delivery between agents. Agent out → another agent or human relies on it → handoff needs more than "looks good." Define checkable expectations before work, generate evidence as side effect of work, validate vs external anchors, not self-assessment. Core: fidelity can't be measured internally. Agent can't reliably verify own compressed out → verification needs external reference point.

## Use When

- Multi-agent workflow hands deliverables from one agent to another
- Agent produces external-facing out (reports, code, deployments) → human relies on it
- Deliverable = change in another system (post published, msg sent, record updated, payment moved) → successful tool res proves only that req was accepted
- Agent summarizes, compresses, or transforms data → summary must faithfully represent source
- Team coordination pattern needs structured handoff validation between members
- Need trust boundaries → what requires verification vs what can be trusted
- Audit trail required for compliance or reproducibility

## In

- **Required**: Deliverable to verify (file, artifact, report, or structured out)
- **Required**: Expected outcome spec (what "done" looks like)
- **Optional**: Source material (fidelity checks on summaries or transforms)
- **Optional**: Trust boundary class (`cross-agent`, `external-facing`, `internal`)
- **Optional**: Verification depth (`spot-check`, `full`, `sample-based`)
- **Optional**: External side effect → next actor + surface it reads (Step 3.5)

## Do

### Step 1: Define Expected Outcome Spec

Before exec, write what "done" looks like → concrete, checkable conditions. Verifiable assertions, not subjective criteria ("good quality").

Categories:

- **Existence**: File at path, endpoint responds, record present in DB
- **Shape**: Out has N cols, JSON matches schema, fn has expected signature
- **Content**: Value in range, string matches pattern, list contains required items
- **Behavior**: Test suite passes, cmd exits 0, API returns expected status code
- **Consistency**: Out hash matches in hash, row count preserved after transform, totals reconcile

Example spec: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#expected-outcome-specification).

**Got:** Written spec, at least 1 checkable condition per deliverable. Every condition machine-verifiable (script or cmd, not only reading + judging).

**If err:** Can't state outcome concretely → task underspecified. Push back on task definition before proceeding: vague expectations → unverifiable work.

### Step 2: Evidence Trail During Exec

Work proceeds → emit structured evidence as side effect. Evidence trail not separate verification step: exec itself produces it.

Evidence types: timing, checksums, test results, diff summary, tool versions ([example record](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-record)).

Practical cmds per evidence type: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#evidence-commands).

**Got:** `evidence/` dir (or structured log) with at least checksums + timing for every produced artifact. Evidence generated as part of work, not reconstructed after fact.

**If err:** Evidence generation interferes with exec → capture what you can without blocking work. Min: record file checksums after completion → enables later verification even if real-time evidence not captured.

### Step 3: Validate Deliverables vs Expected

After exec, check deliverable vs spec from Step 1. Use external anchors — test suites, schema validators, checksums, row counts — not asking producer "is this correct?"

Cmds per category: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#validation-commands).

**Got:** All checks pass. Results recorded as structured out (PASS/FAIL per condition) alongside evidence trail from Step 2.

**If err:** Don't silently accept partial passes. Any FAIL → structured disagreement, Step 6. Record which passed + which failed: partial results still valuable evidence.

### Step 3.5: Verify External Side Effects with Completion Receipt

Deliverable = change in another system → no file to hash, and successful tool res proves only that req was accepted. Every external action = 2 phases: write, then independent read of resulting state through surface that next actor will use.

1. Before write, choose rung that effect needs (`target_level`: `visible` or `usable_by_actor`, never `accepted`, by its trust boundary in Step 5). Name next actor, surface that rung is read through, and failure domain that read must be independent from (writer path, read path, shared deps).
2. Set `effect`: `write` for create or update, `removal` for delete or revocation. Then read destination through that surface, keep `prior_hash`: its canonical fields before write (removal: those of object about to go), hashed as in sub-step 3, or `null` if no object exists yet.
3. Write. Keep write receipt + `intent_hash`: hash of canonical fields you meant to write, normalized to destination's schema. Removal writes no fields → its `intent_hash` is `null`.
4. Read destination back through that surface, hash same fields as they now stand, normalized same way (`canonical_hash`). Equal to `intent_hash` → destination holds what was intended. Equal to `prior_hash` → destination still shows state before write. Removal: read id itself. Evidence = destination's direct answer that id is gone (Check outcomes), not hash; `canonical_hash` covers whatever read still returns, or is `null`.
5. Record highest rung that evidence has reached as `claim_level`, and what latest read found as `check`.

| Rung | Means | Reached only by |
|---|---|---|
| `accepted` | Transport returned success, for removal too | Write receipt |
| `visible` | Object + its canonical fields exist at destination; removal: destination answers directly that id is gone | Independent read through named observer surface |
| `usable_by_actor` | Next actor's own surface shows it; removal: that surface answers that id is gone | Read through that actor's surface |

<!-- outcome-vocabulary:begin - byte-identical in verify-agent-output and record-negative-evidence, pinned by scripts/test/outcome-vocabulary.test.js -->
**Check outcomes.** What record claims and what checking that claim found = separate fields. Check recorded with 1 of 5 outcomes, same in `verify-agent-output` and `record-negative-evidence`:

| `outcome` | Meaning |
|---|---|
| `verified` | Check ran, found positive evidence for claim |
| `failed` | Check ran, found evidence that contradicts claim |
| `unresolvable` | Check ran, could not resolve what the record names (id, surface, rule) |
| `absent` | Check ran in named place, found nothing of claimed effect |
| `not_checked` | No check against source outside actor's own account has run |

```yaml
check:
  outcome: not_checked   # verified | failed | unresolvable | absent | not_checked
  checked_by: null       # who ran the check
  at: null               # when it ran
  evidence: null         # the value or line the outcome rests on
```

What counts: where evidence comes from, not who reads it. `verified`, `failed`, `unresolvable`, and `absent` rest on source outside actor's own account (destination read back, gate's log, scheduler ledger). What actor reports about itself (own log, memory, or summary) is `not_checked`. `verified` needs something seen → confirmed absence is `absent`, never `verified`. Removal: destination's direct answer that this id is gone is that positive evidence: 410 or revocation entry, or 404 from read path that answers 404 only for missing ids, never for refused access. Never fold `absent` or `not_checked` into `failed` or `verified`: finding nothing contradicts nothing; unchecked claim has not passed.

These 5 values, kept apart from what record claims, follow list proposed in comment on agent-almanac issue #649.
<!-- outcome-vocabulary:end -->

`claim_level` rises to rung only on `verified` read of that rung. Receipt done when that level equals `target_level`. Until then receipt state = `written_pending_observer_visibility`: a check reads `not_checked` or `absent` (or `verified` through path that is not independent, per "If err" below), and receipt carries deadline (`expires_at`) + `expiry_action`: `observe` again, `draft` correction, `ask` human, or `abort`, never blind re-write.

On a receipt, each outcome has 1 handling, same in `check` and `witness_check`. `absent` inside window = pending: any read that finds no object (404 on created id), or only state recorded before write (`canonical_hash` equal to `prior_hash`, as on lagging replica), is `absent`, not `failed`. On removal, only direct answer above is `verified` → 404 from any other read path, or object still found unchanged, is `absent`. `failed` = state that lag cannot explain: after create or update, any read matching neither `prior_hash` nor intent (wrong content, wrong destination); removal's object found changed but not revoked; or state of non-null `prior_hash` still showing after `expires_at`. In all 3 cases, stop + report it (Step 6). `unresolvable` = read could not be made at all (malformed id, or surface that errors or refuses access) → report as meta-failure of Step 6, not as pending. Receipt still `absent` or `not_checked` at `expires_at` → run its `expiry_action`; report says which of the two it was.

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

**Witness independence.** A read is independent only of failure domain you named. Use witness outside platform when fault shared across platform's own surfaces could fake completion of money movement, irreversible deletion, identity or access change, or public commitment. Test: if platform lied consistently across its own surfaces, could you still retry or undo safely? Record that witness as `witness_surface` + `witness_check` (`check`'s 4 fields), beside platform's own answer in `check`. Irreversible deletion: `check` holds destination's direct answer that id is gone, `witness_check` holds outside read showing it gone by same standard. `claim_level` reaches `target_level` only when both are `verified`; each read keeps its own outcome.

**Retry discipline.** Retry observation freely inside window. Retry write only with fresh authorization or idempotency proof. `expires_at` passes → run `expiry_action`, do not re-send. Worked examples: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md).

**Got:** Every external side effect has receipt naming its `effect`, next actor, observer surface, and failure domain, with `prior_hash`, `target_level`, `claim_level`, and `check` (and `witness_check` where required) recorded separately.

**If err:** No independent read path exists → a read through writer's own path still records what it found as `check`, but `claim_level` stays `accepted`: any higher rung needs independent read. Never report effect as done. Name missing surface in structured disagreement (Step 6).

### Step 4: Fidelity Checks on Compressed Outs

Agent summarizes, compresses, or transforms → out smaller than in by design. Summary can't be verified by reading summary alone → compare vs source. Sample-based spot checks → verify fidelity.

Procedure:

1. Random sample from source (3-5 items spot, 10% thorough)
2. Per sampled item → verify accurately represented in compressed out
3. Check fabricated content: items in out that have no source

Shell version of these 3 checks: [references/EXAMPLES.md](../../../../skills/verify-agent-output/references/EXAMPLES.md#fidelity-spot-check).

Text summaries, exact match impossible → verify key claims:

- Quoted stats match source data
- Named entities in summary exist in source
- Causal claims or rankings supported by underlying data
- No items in summary that are absent from source

**Got:** All sampled items accurately represented. No fabricated content. Key stats in summary match values computed from source.

**If err:** Fidelity checks fail → summary can't be trusted. Report specific discrepancies in structured disagreement format, Step 6. Producer must re-derive summary from source, not patch existing out.

### Step 5: Classify Trust Boundaries

Not everything needs verification. Over-verification has own cost → slower exec, more complexity, possible false confidence in verification itself. Classify outs by trust level → focus effort where it matters.

Trust boundary classes:

| Boundary | Verification Required | Examples |
|---|---|---|
| **Cross-agent handoff** | Yes — always | Agent A produces data Agent B consumes; team member passes deliverable to lead |
| **External-facing output** | Yes — always | Reports to humans, deployed code, published pkgs, API responses |
| **External side effect, reversible** | Yes — completion receipt | Draft saved, label added, reaction posted |
| **External side effect, irreversible** | Yes — receipt with outside witness | Money moved, data deleted, access granted, public commitment |
| **Compressed/summarized** | Yes — sample-based | Any out smaller than its in by design (summaries, aggregations, extracts) |
| **Internal intermediate** | No — trust, but record checksums | Temp files, intermediate computation results, internal state between steps |
| **Idempotent operations** | No — verify once | Config file writes, deterministic transforms, pure fns with known inputs |

Apply proportionally:

- **Cross-agent handoffs**: Full validation vs expected outcome spec (Step 3)
- **External-facing outs**: Full validation + fidelity checks if summarized (Steps 3-4)
- **External side effects** (Step 3.5): Reversible → target at least `visible`, read back id + one critical field. Irreversible → target `usable_by_actor`, read back destination, content hash, actor-visible state, and timestamp, in `check` and in outside `witness_check`
- **Internal intermediates**: Record checksums only (Step 2) → verify on demand if downstream fails
- **Idempotent ops**: Verify on first exec, trust on repeat

**Got:** Each deliverable classified into 1 trust boundary category. Verification effort concentrated on cross-agent + external-facing boundaries.

**If err:** In doubt → verify. Cost of false trust (accepting bad out) almost always > cost of unnecessary verification. Default: verify. Relax only when you have evidence that boundary is safe.

### Step 6: Report Structured Disagreements on Fail

Verification fails → structured disagreement, never silent accept or silent reject. Makes failure actionable → tells producer (or human) exactly what was expected, what was received, where gap is.

Open report with `verification_result: FAIL`, `deliverable`, `timestamp`. Under `failures`: each failed `check` with its `expected` + `actual` values, `severity`, `note`. Passed checks under `passes`. End with `recommendation` ([example report](../../../../skills/verify-agent-output/references/EXAMPLES.md#disagreement-report)).

Principles:

- **Specific**: "3 negative scores found in rows 42, 187, 301" not "some values are wrong"
- **Both expected + actual**: Gap is what matters
- **Classify severity**: `error` (blocks acceptance), `warning` (accept with caveat), `info` (noted for record)
- **Recommend action**: Fix-and-rerun vs accept-with-caveat vs reject outright
- **Never silently accept**: Social trust ("the other agent said it's fine") = attack vector. Trust evidence, not assertion.

**Got:** Every verification failure → structured disagreement with at least: failed check, expected value, actual value, severity.

**If err:** Verification process itself fails (e.g., validation script errors out) → report as meta-failure. Inability to verify = finding: deliverable unverifiable in current form, worse than known failure.

## Check

- [ ] Expected outcome spec exists before exec begins
- [ ] Spec contains only machine-verifiable conditions (no subjective criteria)
- [ ] Evidence trail generated during exec (checksums, timing, test results)
- [ ] Evidence is side effect of work, not separate post-hoc step
- [ ] Deliverables validated vs external anchors (tests, schemas, checksums)
- [ ] No deliverable verified by asking its producer "is this correct?"
- [ ] Every external side effect has completion receipt; no rung above `accepted` claimed without `verified` check
- [ ] Writes retried only with fresh authorization or idempotency proof
- [ ] Compressed or summarized outs include sample-based fidelity checks
- [ ] Fidelity checks compare vs source material, not summary itself
- [ ] Trust boundaries classified (cross-agent, external, internal)
- [ ] Verification effort proportional to trust boundary severity
- [ ] Verification failures produce structured disagreements (expected vs actual)
- [ ] No verification failure silently accepted or silently rejected

## Traps

- **Verifying out by asking producer**: Agent can't reliably verify own work. "I checked and it looks correct" ≠ verification. External anchors (tests, checksums, schemas) = verification. As rtamind observes: fidelity can't be measured internally.
- **Post-hoc evidence reconstruction**: Generating evidence after fact ("let me compute the checksum of what I think I produced") unreliable. Evidence must be side effect of exec, captured in real time. Reconstructed evidence proves only what exists now, not what was produced.
- **Verification as infallible**: Verification itself can have bugs. Passing test suite ≠ code correct; = code satisfies tests. Keep verification proportional, acknowledge limits, don't treat green checks as absolute truth.
- **Social trust as substitute**: "Agent A is reliable, so I'll skip verification" = attack vector. As Sentinel_Orol notes, trust without verification is exploitable. Verify based on boundary class, not producer's reputation.
- **Wrong R binary on hybrid systems**: WSL or Docker → `Rscript` may resolve to cross-platform wrapper, not native R. Check: `which Rscript && Rscript --version`. Prefer native R binary (e.g., `/usr/local/bin/Rscript` on Linux/WSL) for reliability. See [Setting Up Your Environment](../../../../guides/setting-up-your-environment.md) for R path config.
- **Echoing source payload as destination proof**: Re-hashing what you sent proves only that your copy is unchanged. `intent_hash` = fields you meant to write; `canonical_hash` = same fields read back from destination; both normalized same way. Only second is evidence of effect.
- **"Independent" as label**: Second surface over same write path, storage, or replica shares fault it should catch. Name failure domain that witness is independent of (Step 3.5).
- **Trusting runner's log over state**: Job's log can say "failed" for work that landed, or "done" for work that did not. Read destination; log = actor's testimony, `not_checked`.

## →

- `fail-early-pattern` — complementary: fail-early catches bad in at start; verify-agent-output catches bad out at end
- `security-audit-codebase` — overlapping: security audits verify code meets security expectations, specific case of deliverable validation
- `honesty-humility` — complementary: honest agents acknowledge uncertainty → verification gaps visible, not hidden
- `review-skill-format` — verify-agent-output can validate that produced SKILL.md meets format requirements, concrete instance of deliverable validation
- `create-team` — teams coordinating multiple agents benefit from structured handoff validation at each coordination step
- `test-team-coordination` — tests whether team handoffs produce verifiable deliverables, exercising this skill's procedures end to end
- `record-negative-evidence` — mirror image: records action agent did not take, same check outcomes as Step 3.5
- `circuit-breaker-pattern` — complementary: degrades gracefully when tool call fails; completion receipt confirms call that reported success
