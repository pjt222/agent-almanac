<p align="center">
  <img src="viz/public/logo-transparent.png" alt="Agent Almanac" width="256">
</p>

# Agent Almanac

[![npm version](https://img.shields.io/npm/v/agent-almanac.svg)](https://www.npmjs.com/package/agent-almanac)
[![Validate Skills](https://github.com/pjt222/agent-almanac/actions/workflows/validate-skills.yml/badge.svg)](https://github.com/pjt222/agent-almanac/actions/workflows/validate-skills.yml)
[![Update READMEs](https://github.com/pjt222/agent-almanac/actions/workflows/update-readmes.yml/badge.svg)](https://github.com/pjt222/agent-almanac/actions/workflows/update-readmes.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Sponsor](https://img.shields.io/github/sponsors/pjt222?style=flat&logo=GitHub-Sponsors&logoColor=%23EA4AAA&label=Sponsor)](https://github.com/sponsors/pjt222)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/pjt222/agent-almanac)

A library of executable skills, specialist agents, and pre-built teams for [Claude Code](https://docs.anthropic.com/en/docs/claude-code) and compatible AI tools. Define repeatable engineering procedures once and have AI agents execute them with built-in validation and error recovery. Compose specialists into review teams that catch issues a single reviewer would miss. Built on the [Agent Skills open standard](https://agentskills.io).

## At a Glance

<!-- AUTO:START:stats -->
- **376 skills** across 67 domains — structured, executable procedures
- **76 agents** — specialized Claude Code personas covering development, review, compliance, and more
- **22 teams** — predefined multi-agent compositions for complex workflows
- **36 guides** — human-readable documentation across workflow, infrastructure, reference, design, and investigation
- **Interactive visualization** — force-graph explorer with 376 R-generated skill icons and 9 color themes
<!-- AUTO:END:stats -->

## How It Works

| Building Block | Location | Purpose |
|----------------|----------|---------|
| **[Skills](skills/README.md)** | `skills/<skill-name>/SKILL.md` | Executable procedures (*how*) |
| **[Agents](agents/README.md)** | `agents/<name>.md` | Specialized personas (*who*) |
| **[Teams](teams/README.md)** | `teams/<name>.md` | Multi-agent compositions (*who works together*) |
| **[Guides](guides/README.md)** | `guides/<name>.md` | Human-readable reference (*context*) |

Ask Claude Code to review your R package, and the [r-package-review](teams/r-package-review.md) team activates 4 agents — each following specialized skills for code quality, architecture, security, and best practices — then synthesizes their findings into a single report.

### Works with

Skills follow the [Agent Skills open standard](https://agentskills.io) and work with any tool that reads markdown:

| Tool | Integration | Details |
|------|-------------|---------|
| **Claude Code** | Full (skills, agents, teams) | Plugin install or `.claude/` symlinks |
| **Codex (OpenAI)** | Skills | Symlink into `.agents/skills/` |
| **Cursor** | Skills | Map to `.cursor/rules/*.mdc` files |
| **Gemini CLI, Aider, etc.** | Skills | Point context to any `SKILL.md` file |

Agents and teams use Claude Code's subagent architecture. For other tools, skills are the primary integration surface. See [skills/README.md](skills/README.md#consuming-skills-from-different-systems) for setup instructions.

## Quick Start

Choose a path. Full per-OS runbook with prereqs, verification, and updating: [Installation guide](guides/installation.md).

### Path 1 — Reference a skill (zero install)

```
> "Follow skills/commit-changes/SKILL.md to stage and commit my changes"
```

### Path 2 — Claude Code plugin (recommended)

```bash
git clone https://github.com/pjt222/agent-almanac.git ~/dev/agent-almanac

# One-time local marketplace setup
mkdir -p ~/.claude-marketplace/{plugins,.claude-plugin}
cat > ~/.claude-marketplace/.claude-plugin/marketplace.json << 'EOF'
{
  "name": "local",
  "owner": { "name": "self" },
  "plugins": [{
    "name": "agent-almanac",
    "source": "./plugins/agent-almanac",
    "category": "development"
  }]
}
EOF
ln -s ~/dev/agent-almanac ~/.claude-marketplace/plugins/agent-almanac

claude plugin marketplace add ~/.claude-marketplace
claude plugin install agent-almanac@local
```

<!-- AUTO:START:plugin-discovery -->
Auto-discovers all 376 skills and 76 agents. To use a team, read its definition in `teams/<name>.md` and spawn each listed member as a subagent via the [Agent tool](guides/creating-agents-and-teams.md) (`subagent_type`), coordinating them with SendMessage under the session's single implicit team. Windows / macOS variants in the [Installation guide](guides/installation.md#phase-1--plugin-install-claude-code-native).
<!-- AUTO:END:plugin-discovery -->

### Path 3 — Global CLI (cross-framework)

**Requires Node.js 26 or newer** (`engines` in `package.json`; raised from 22.12 in #1012).
`npm install` only *warns* on an engine mismatch rather than failing, so on an older Node the
install appears to succeed on a version the CLI is no longer tested on — check with `node --version` first.

```bash
npm install -g agent-almanac            # the CLI, with every skill, agent, team and guide in its package
agent-almanac detect                    # frameworks found in the current directory
agent-almanac list                      # the catalogue; outside a checkout, the one shipped in the package
agent-almanac install commit-changes    # refused by default from the npm package (see below)
```

Outside a checkout, `list`, `search` and `audit` read the content shipped in the CLI's own
package. `install` (like `gather` and `sync`) refuses to install from it by default. It installs
by linking your frameworks' skill folders to the content, and npm says nothing about links it did
not make: `npm uninstall` leaves links into the package dangling, and `npm update` can break them
or silently change the content under them. The refusal names three ways forward:

- **From a clone (recommended).** The links then point at a directory you control. Pass `--source`
  on every install from that project, not only the first: root detection does not yet follow the
  links `install` makes, so without the flag the CLI finds the npm package again and refuses.
  ```bash
  git clone https://github.com/pjt222/agent-almanac.git ~/agent-almanac
  agent-almanac install commit-changes --source ~/agent-almanac
  ```
- **Copied out of the npm package.** Each item is copied into your frameworks' folders, with a
  marker that records the package version and a checksum of every file. The copies do not change
  with `npm update` and stay after `npm uninstall`, so nothing needs removing first.
  ```bash
  agent-almanac install commit-changes --from-package copy
  ```
  `agent-almanac audit` warns, and exits 0, when the CLI's version differs from the copies' or a
  copy was edited. To update copies, run `install <names> --force --from-package copy`, which
  replaces only copies you have not edited. `agent-almanac uninstall <names>` removes a copy only
  while every file in it is as copied: it keeps an edited copy and names the changed files. Line
  endings turned into CRLF do not count as edits. Where the CLI links or copies, a link can be
  removed by `uninstall`, `scatter` and `sync`, or replaced by `install --force`, whoever made it;
  what it points to is not touched. Otherwise no command removes a file or directory it did not
  make, with two exceptions: files an OS or editor drops (`.DS_Store`, `Thumbs.db`, `desktop.ini`,
  vim swap files, emacs auto-save and lock files, and `.pyc` or `.pyo` files under `__pycache__`),
  which do not count as edits and go with the copy, as does a directory in the copy with no file
  or link below it but those, an empty one included; and a change saved to a copy while
  `uninstall`, `scatter`, `sync` or `install --force` is checking it, which can be removed or
  replaced with the copy, because the check and the removal are not one atomic step.
  - **The same scope and frameworks, and every name.** Run `audit` and `uninstall` with the
    install's `-g` or `--scope` and `-f`, or, without `-f`, where `agent-almanac detect` lists the
    frameworks the install did: a bare `audit` after a `-g` install reads the project and reports
    nothing installed. Give `uninstall` every id on the install's `+` lines, as for links below.
  - Measured on Linux (WSL); copy mode on Windows is unmeasured.
- **Into the npm package anyway.** It warns. `agent-almanac audit` reports any link that broke and
  exits 3; it does not report that an `npm update` changed the content under a link.
  ```bash
  agent-almanac install commit-changes --from-package link
  ```
  `npm uninstall -g` removes the `agent-almanac` command along with the package and leaves the
  links dangling, so only another install of the CLI can audit them. Remove the links before
  `npm uninstall -g`: `agent-almanac uninstall <names>` for what `install` or `sync` linked, and
  `agent-almanac scatter <team>` for what `gather` linked.
  - **The same scope and frameworks.** Pass the same `-g` or `--scope` and the same `-f` the
    install used. Without `-f`, frameworks are detected in the current directory, under `-g` too,
    so run `uninstall` or `scatter` where `agent-almanac detect` lists the frameworks the install
    did. `uninstall` takes no `--from-package`.
  - **Every name.** `<names>` is each skill and agent id on the install's `+` lines: what
    `--domain`, `--with-deps`, `-a`, `-t` or a manifest's domain or `*` entry expanded to, not the
    argument you gave the flag. `uninstall` expands nothing and exits 0 whether or not it removed
    anything, so check afterwards that `agent-almanac list --installed`, with the same scope and
    frameworks, prints only its heading, `Installed content:`. It lists Claude Code's agents link
    as `agents`, which `uninstall` skips; any agent id removes that link.
  - **Before an install from a clone.** A later `install` or `gather` from a clone keeps an
    existing link into the package (`install` needs `--force` to replace it), so scatter or
    uninstall it first.

15 adapters: Claude Code, Cursor, Codex, Gemini, Aider, OpenCode, Windsurf, Vibe, Hermes, OpenClaw, AI Edge, Copilot, pi (pi.dev), Antigravity CLI, and Universal. Universal's `.agents/skills/` also reaches any other tool that reads that folder. See [cli/README.md](cli/README.md).

### Path 4 — pi package (pi.dev)

```bash
pi install npm:agent-almanac            # a curated set of skills, for pi only, from the first release after 1.9.1
```

**Needs a release after 1.9.1.** 1.9.1 and earlier have no `pi` key, so pi loads every skill they ship (371 in 1.9.1), and the install gives no warning. `npm view agent-almanac pi` prints the curated list for a version that carries it, and nothing for 1.9.1.

The pi package carries a curated set, not every skill. pi lists every installed skill's name, description and path in each request, and all of them would add about 65,000 tokens (measured with pi 1.4.0 in `tests/results/2026-10-22-pi-package-manifest/`; the figure grows with the length of the install path). The set is the AI-welfare skills (`meditate`, `heal`, `breathe`, `rest`, `honesty-humility` and their kin), the reasoning-balance skills (`redirect`, `awareness`, …) and advocatus-diaboli's review skills (`argumentation`, `review-research`, …), with `bootstrap-agent-identity`. `pi.skills` in `package.json` lists them. To narrow it further, use pi's settings filter (`{"source": "npm:agent-almanac", "skills": [...]}`). For any skill outside the set, install it with the CLI (Path 3), since pi also reads the universal adapter's `.agents/skills/`.

### Path 5 — Antigravity CLI (`agy`) plugin

Do **not** run `agy plugin install` directly against a raw `agent-almanac` checkout: `agy plugin install` copies the entire tree (`viz/`, `tests/`, `i18n/`, `_template` scaffolding) into `~/.gemini/config/plugins/` and leaves `0/76` agents loadable because raw `agents/*.md` declare Claude `model:` tiers (`sonnet`/`opus`).

Instead, either install selectively with the CLI adapter (`agent-almanac install <id> -f antigravity`, Path 3) or build and install a clean, validated plugin bundle:

```bash
npm run build:antigravity-plugin -- --out /tmp/agent-almanac-agy-plugin
agy plugin validate /tmp/agent-almanac-agy-plugin --strict
agy plugin install /tmp/agent-almanac-agy-plugin
```

By default `--set curated` bundles the 28-skill curated set from `package.json`'s `pi.skills` (~4.2K tokens of skill metadata) plus all 76 translated agents (~3.2K tokens, YAML-sequence `tools:`, Claude `model:` tiers omitted), excluding `_template`, `viz/`, `tests/`, and `i18n/`. Pass `--set full` to include all 375 skills (~55.4K tokens of skill metadata; note Antigravity's customization context budget), `--skills id1,id2`, or `--agents none`. Measured with `agy 1.5.20` in `tests/results/2026-11-30-antigravity-plugin/RESULT.md`.

### Verify

```bash
cd ~/dev/agent-almanac
npm install && npm test           # repo integrity + README freshness
claude plugin list | grep agent-almanac
```

In a fresh Claude Code session, type `/commit-changes` — should resolve. Empty result → see [Installation troubleshooting](guides/installation.md#troubleshooting).

### Explore visually

```bash
cd viz && npm install && bash build.sh && npm run dev
# Open http://localhost:5173 for the interactive force-graph explorer
```

Requires R 4.5.x or Docker; per-OS R paths in the [Installation guide](guides/installation.md#visualization-pipeline-viz). See [viz/README.md](viz/README.md) for build internals.

## Directory Map

<!-- AUTO:START:dirmap -->
```
agent-almanac/
  .claude-plugin/  Plugin manifest for Claude Code plugin installation
  skills/          376 executable procedures across 67 domains
  agents/          76 specialist personas
  teams/           22 multi-agent compositions with 8 coordination patterns
  guides/          36 human-readable reference docs
  viz/             Interactive force-graph explorer with R-generated icons
  tests/           31 test scenarios for validation
  i18n/            Translations (10 locales: de, zh-CN, ja, es, caveman-lite, caveman, caveman-ultra, wenyan-lite, wenyan, wenyan-ultra)
  cli/             Universal installer CLI (npm install -g agent-almanac)
  scripts/         Build and CI automation
  sessions/        Tending session archives
```
<!-- AUTO:END:dirmap -->

## Guides

New here? Start with [Understanding the System](guides/understanding-the-system.md). See [all guides](guides/README.md) for the full categorized list.

<!-- AUTO:START:guides -->
**Workflow**

- [Understanding the System](guides/understanding-the-system.md) — Entry point: what skills, agents, and teams are, how they compose, and how to invoke them
- [Creating Skills](guides/creating-skills.md) — Authoring, evolving, and reviewing skills following the agentskills.io standard
- [Creating Agents and Teams](guides/creating-agents-and-teams.md) — Designing agent personas, composing teams, and choosing coordination patterns
- [Creating Workflows](guides/creating-workflows.md) — Authoring code-driven orchestration workflows — the meta contract, the agent/parallel/pipeline/phase primitives, and the capability rule
- [Coordinating Peer Sessions](guides/coordinate-peer-sessions.md) — Working safely when a second interactive session shares your worktree — declaring path scope before the first edit, index etiquette, what the guard cannot see, and dividing the labour when one session leads
- [Running a Code Review](guides/running-a-code-review.md) — Multi-agent code review using review teams for R packages and web projects
- [Managing a Scrum Sprint](guides/managing-a-scrum-sprint.md) — Running Scrum sprints with the scrum-team: planning, dailies, review, and retro
- [Visualizing Workflows with putior](guides/visualizing-workflows-with-putior.md) — End-to-end putior workflow visualization from annotation to themed Mermaid diagrams
- [Running Tending](guides/running-tending.md) — AI meta-cognitive tending sessions with the tending team
- [Running a Translation Campaign](guides/running-a-translation-campaign.md) — End-to-end guide for translating all skills, agents, teams, and guides into supported locales using the translation-campaign team
- [Unleash the Agents](guides/unleash-the-agents.md) — Structured multi-agent consultation at three tiers for open-ended hypothesis generation
- [Team Assembly Prompt Patterns](guides/team-assembly-prompt-patterns.md) — How to phrase requests to Claude Code for multi-agent team work at every level of specificity
- [Production Coordination Patterns](guides/production-coordination-patterns.md) — Real-world multi-agent orchestration patterns: barrier synchronization, silence budgets, health checks, degraded-wave policies, and cost-aware scheduling
- [AgentSkills Alignment](guides/agentskills-alignment.md) — Standards compliance audits using the agentskills-alignment team for format validation, spec drift detection, and registry integrity
- [Edge Computing Deployment](guides/edge-computing-deployment.md) — Install agent-almanac skills on edge LLMs (Gemma 4 via AI Edge Gallery) with distilled content, token budgets, and offline bundles
- [Self-Continuation Loops Playbook](guides/self-continuation-loops-playbook.md) — Choose among ScheduleWakeup, CronCreate loops, and loop.md; select sentinels; plan for the 7-day age-out
- [Headless WebGL Verification](guides/headless-webgl-verification.md) — Proving a WebGL/GPGPU/WebAudio app rendered in headless Chromium — SwiftShader/ANGLE flags, capability probes, pixel-luminance assertions, HMR traps
- [Driving the Copilot Review Loop](guides/copilot-review-loop.md) — Converging a PR to a clean GitHub Copilot review pass — thread IDs, the fix/reply/resolve/re-request cascade, and reading the bot's verdict

**Infrastructure**

- [Installation](guides/installation.md) — OS-aware install runbook covering plugin install, global CLI, prereqs, verification, and updating across Linux, macOS, Windows, WSL2, and Codespaces
- [Almanac Skills in a pi-durable Host](guides/almanac-skills-in-pi-durable.md) — Offer agent-almanac skills to an agent built on pi-durable: a system-prompt section that lists them and the read tool that loads one
- [Setting Up Your Environment](guides/setting-up-your-environment.md) — WSL2 setup, shell config, MCP server integration, and Claude Code configuration
- [Symlink Architecture](guides/symlink-architecture.md) — How symlinks enable multi-project discovery of skills, agents, and teams through Claude Code
- [R Package Development](guides/r-package-development.md) — Package structure, testing, CRAN submission, pkgdown deployment, and renv management
- [WSL Maintenance & Claude Code Reference](guides/wsl-maintenance.md) — WSL2 vhdx disk reclamation, Claude Code permission modes, and periodic security-scan greps for a WSL-based dev environment
- [Protecting GitHub Repositories](guides/protecting-github-repositories.md) — Honest threat model, tiered checklist, rulesets vs branch protection, and the CI-bot bypass problem for hardening a public GitHub repo

**Reference**

- [Quick Reference](guides/quick-reference.md) — Command cheat sheet for agents, skills, teams, Git, R, and shell operations
- [Agent Best Practices](guides/agent-best-practices.md) — Design principles, quality assurance, and maintenance guidelines for writing effective agents
- [Agent Configuration Schema](guides/agent-configuration-schema.md) — YAML frontmatter field definitions, validation rules, and JSON Schema for agent files
- [Content Styleguide](guides/content-styleguide.md) — Canonical markdown formatting conventions for skills, agents, teams, and guides — tables, code fences, headings, lists, and links
- [Choosing an HTR/OCR Engine](guides/choosing-an-htr-ocr-engine.md) — Decision framework for selecting a handwritten-text-recognition engine — deployment model, API entitlement, vision-LLM vs dedicated HTR, CER pitfalls
- [The Caveman Spellbook](guides/caveman-spellbook.md) — Six grunt-level compression modes for agent-almanac content — a homage to JuliusBrussee/caveman, from lite filler-stripping to extreme classical Chinese abbreviation

**Design**

- [Extracting Project Essence](guides/extracting-project-essence.md) — Multi-perspective framework for extracting skills, agents, and teams from any codebase using the metal skill
- [Epigenetics-Inspired Activation Control](guides/epigenetics-activation-control.md) — Runtime activation profiles controlling which agents, skills, and teams are expressed, grounded in molecular epigenetics
- [Understanding the Synoptic Mind](guides/understanding-the-synoptic-mind.md) — The adaptic concept — panoramic synthesis through simultaneous multi-domain awareness, theoretical foundations, and practical use
- [Agent Memory Hygiene](guides/agent-memory-hygiene.md) — Three-layer model — weights, retrieval, behavior — for diagnosing what kind of forgetting a memory problem actually needs and applying the right tool

**Investigation**

- [Reverse-Engineering a CLI Harness](guides/reverse-engineering-a-cli-harness.md) — Five-phase methodology for legitimate integration research against a closed-source CLI harness — baseline, flag discovery, dark-launch detection, wire capture, redaction discipline
<!-- AUTO:END:guides -->

## Translations

<!-- AUTO:START:translations -->
| Locale | Language | Skills | Agents | Teams | Guides | Total | Stubs | Unjudged |
|---|---|---|---|---|---|---|---|---|
| de | Deutsch | 340/376 | 3/76 | 1/22 | 2/36 | 346/510 (67.8%) | 43 | 1 |
| zh-CN | 简体中文 | 346/376 | 3/76 | 1/22 | 2/36 | 352/510 (69%) | 34 | 4 |
| ja | 日本語 | 347/376 | 3/76 | 1/22 | 2/36 | 353/510 (69.2%) | 34 | 3 |
| es | Español | 334/376 | 3/76 | 1/22 | 2/36 | 340/510 (66.7%) | 48 | 2 |
| caveman-lite | Caveman Lite | 346/376 | 0/76 | 0/22 | 0/36 | 346/510 (67.8%) | 6 | 0 |
| caveman | Caveman | 346/376 | 0/76 | 0/22 | 0/36 | 346/510 (67.8%) | 6 | 0 |
| caveman-ultra | Caveman Ultra | 346/376 | 0/76 | 0/22 | 0/36 | 346/510 (67.8%) | 6 | 0 |
| wenyan-lite | 文言文輕 | 345/376 | 0/76 | 0/22 | 0/36 | 345/510 (67.6%) | 6 | 1 |
| wenyan | 文言文 | 345/376 | 0/76 | 0/22 | 0/36 | 345/510 (67.6%) | 6 | 1 |
| wenyan-ultra | 文言文極 | 345/376 | 0/76 | 0/22 | 0/36 | 345/510 (67.6%) | 6 | 1 |
<!-- AUTO:END:translations -->

See [i18n/README.md](i18n/README.md) for the translation contributor guide.

## Plugin Packaging

Agent-almanac is packaged as a Claude Code plugin at `.claude-plugin/plugin.json`. When installed, Claude Code auto-discovers all skills and agents:

<!-- AUTO:START:plugin-table -->
| Component | Discovery | Count |
|-----------|-----------|-------|
| Skills | `skills/*/SKILL.md` | 376 |
| Agents | `agents/*.md` | 76 |
| Teams | Bundled but not auto-discovered | 22 |
<!-- AUTO:END:plugin-table -->

Teams are not a plugin-native content type — activate a team by reading `teams/<name>.md` and spawning each listed member as a subagent via the Agent tool (`subagent_type`), coordinating them with SendMessage under the session's single implicit team (see [Creating Agents and Teams](guides/creating-agents-and-teams.md)). `TeamCreate` is a gated FleetView/cloud fallback, not the path for ordinary interactive sessions.

For step-by-step plugin install (POSIX + Windows + macOS variants, prereqs, verification, troubleshooting), see the [Installation guide](guides/installation.md).

## Contributing

Contributions welcome! Start with [CONTRIBUTING.md](CONTRIBUTING.md) — what the library accepts,
the skill checklist, which steps are yours and which are the maintainer's at merge, and what to
expect once a PR is open. Each content type also has its own guide:

- **Skills** — [skills/README.md](skills/README.md) for format and consumption
- **Agents** — [agents/README.md](agents/README.md) for template and best practices
- **Teams** — [teams/README.md](teams/README.md) for coordination patterns
- **Guides** — [guides/README.md](guides/README.md) for categories and template

Update the relevant `_registry.yml` when adding content; the generated README sections are rebuilt
by CI on `main` (`npm run update-readmes` locally, if you want to see them first).

## Support

If Agent Almanac makes your AI tools more capable, consider [sponsoring its development](https://github.com/sponsors/pjt222).

Reliable AI assistance requires structured knowledge — and maintaining that structure is work that the models themselves cannot do.

## License

MIT License. See [LICENSE](LICENSE) for details.
