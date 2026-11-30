# Antigravity CLI (`agy`) plugin packaging verification (#1127)

**Measured 2026-11-30** with Antigravity CLI `agy 1.5.20` on Node `v26.11.1`, Linux (WSL). Repository `main` at `4d189ed0c`, builder on branch `feat/1127-antigravity-plugin`.

## Result

Built both presets with `scripts/build-antigravity-plugin.js`, validated each with `agy plugin validate --strict --json`, and installed the default `curated` bundle via `agy plugin install` into an isolated `HOME`:

| Arm | Skills | Agents | `agy plugin validate --strict` | `agy agent` | Bundle size (`du -sh`) | Skill metadata (`chars` / `~tokens`) | Agent metadata (`chars` / `~tokens`) | Max skill body |
|---|---|---|---|---|---|---|---|---|
| `curated` (`--set curated`, default) | 28 | 76 | **PASS (`findings: []`)** | **76/76** (installed) | **1.5 MB** | `16,613` / `~4,154` | `12,915` / `~3,229` | `23,799 B` |
| `full` (`--set full`) | 375 | 76 | **PASS (`findings: []`)** | *(not installed)* | **9.9 MB** | `221,727` / `~55,432` | `12,915` / `~3,229` | `23,855 B` |

*(Token estimates use `Math.ceil(chars / 4)` over `<name> (~/.gemini/config/plugins/agent-almanac/skills/<id>/SKILL.md): <description>\n` for skills and `<name>: <description>\n` for agents; actual counts vary with the user's home path prefix length.)*

### Installed plugin directory (`~/.gemini/config/plugins/agent-almanac/`)

After `agy plugin install "$T/curated"` in an isolated `HOME`:
- Top-level entries: `LICENSE`, `README.md`, `agents/`, `assets/`, `plugin.json`, `skills/` (`1.5 MB` total).
- Zero repository bloat (`viz/`, `tests/`, `i18n/`, `cli/`, `scripts/`, `node_modules/` absent).
- Zero scaffolding (`skills/_template/` and `agents/_template.md` absent).
- `agy plugin list --json` reports `name: "agent-almanac"`, `version: "1.9.1"`, `enabled: true`, `source: "antigravity"`, `skills` array of 28 IDs, and `agents` array of 76 IDs.
- `agy agent` prints **76** agents (all 76 registry personas, translated with YAML-sequence `tools:` and Claude `model:` tiers omitted).

## Recipe

```bash
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT

# 1. Self-gate both presets
node scripts/build-antigravity-plugin.js --check

# 2. Emit curated and full bundles
node scripts/build-antigravity-plugin.js --out "$T/curated" --set curated --json
node scripts/build-antigravity-plugin.js --out "$T/full" --set full --json

# 3. Validate both strictly with agy
agy plugin validate "$T/curated" --strict --json   # components: 28 skills, 76 agents, findings: []
agy plugin validate "$T/full" --strict --json      # components: 375 skills, 76 agents, findings: []

# 4. Install curated bundle into an isolated HOME and verify discovery
mkdir -p "$T/home" "$T/proj"
git -C "$T/proj" init -q
(cd "$T/proj" && HOME="$T/home" agy plugin install "$T/curated")
(cd "$T/proj" && HOME="$T/home" agy plugin list --json)
(cd "$T/proj" && HOME="$T/home" agy agent) | wc -l # 76
ls -la "$T/home/.gemini/config/plugins/agent-almanac"
du -sh "$T/curated" "$T/full" "$T/home/.gemini/config/plugins/agent-almanac"
```

## What This Does Not Measure

- Live authenticated `agy` session skill activation and runtime context-budget truncation threshold when all 375 skills (`--set full`) are enabled.
- Windows and macOS.
