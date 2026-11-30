/**
 * cli.test.js — Tests for the agent-almanac CLI.
 *
 * Uses node:test (built-in, no dependencies).
 * Run: node --test cli/test/cli.test.js
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, spawnSync } from 'child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, readlinkSync, readFileSync, writeFileSync, statSync, symlinkSync } from 'fs';
import { createHash } from 'crypto';
import { tmpdir, homedir } from 'os';
import { dirname, isAbsolute, resolve } from 'path';
// A namespace import, not named ones: isNpmPackageRoot is new in #606, and a
// named import of an export that does not exist fails the whole file at link
// time — which would make the red-first run at the base commit report one
// SyntaxError instead of the individual tests failing for their own reasons.
import * as resolver from '../lib/resolver.js';
import { rmTree } from '../../scripts/test/_tmp.js';
import { sandboxEnv, SANDBOX_KEYS } from './sandbox-env.js';

// Direct imports for unit tests.
import { ClaudeCodeAdapter } from '../adapters/claude-code.js';
import { CopilotAdapter } from '../adapters/copilot.js';
import { CursorAdapter } from '../adapters/cursor.js';
import { GeminiAdapter } from '../adapters/gemini.js';
import { HermesAdapter } from '../adapters/hermes.js';
import { resolveHermesHome } from '../lib/hermes-home.js';
import { OpenClawAdapter } from '../adapters/openclaw.js';
import { OpenCodeAdapter } from '../adapters/opencode.js';
import { UniversalAdapter } from '../adapters/universal.js';
import { VibeAdapter } from '../adapters/vibe.js';
// New in #1006, so imported the way item-id.js is below: a missing module then
// fails the tests that use it, not the whole file at link time.
const piAgentDir = await import('../lib/pi-agent-dir.js').catch(() => ({}));
const piAdapterModule = await import('../adapters/pi.js').catch(() => ({}));
const { PiAdapter } = piAdapterModule;
const antigravityAdapterModule = await import('../adapters/antigravity.js').catch(() => ({}));
const { AntigravityAdapter } = antigravityAdapterModule;
import { renderSprite, composite, canRenderPixelArt } from '../lib/pixel-renderer.js';
import {
  CAMPFIRE_BURNING, CAMPFIRE_EMBERS, CAMPFIRE_COLD,
  getCampfireSprite,
  createAgentGlyph, getAgentPng, getTeamStrip, getCampfirePng, getCampfireFrames, GLYPH_SIZE,
} from '../lib/sprites.js';
import { installAll, uninstallAll, auditAll, auditExitCode, AUDIT_EXIT, warnUnsupportedScopes } from '../lib/installer.js';
import { getAdapter, listAdapterIds } from '../adapters/index.js';
import { FrameworkAdapter } from '../adapters/base.js';
// childPath and cli/lib/item-id.js are new. A named import of a missing export,
// or any static import of a missing module, fails the whole file at link time,
// so a red-first run at the base commit would report one error instead of the
// individual tests failing for their own reasons.
import * as adapterBase from '../adapters/base.js';
const itemId = await import('../lib/item-id.js').catch(() => ({}));
// A namespace import for the same reason: placeCopy and the rest of the copy
// machinery are new in S3-B2, and the module itself predates them.
import * as placement from '../lib/placement.js';
import * as campfire from '../lib/campfire-reporter.js';
import { loadRegistries } from '../lib/registry.js';
// A namespace import too: defaultSkillIds is new in #994's fix.
import * as registryLib from '../lib/registry.js';
import { findSharedSkills } from '../lib/state.js';
import { makeChalkStub } from '../lib/chalk-stub.js';
import { detectFrameworks } from '../lib/detector.js';
import { buildFireScene } from '../lib/scene.js';
import { canInlineImage, renderInlineImage } from '../lib/inline-image.js';

const CLI = 'node cli/index.js';
const ROOT = process.cwd();

// run() and runAllowFail() spawn the CLI at the repository root. With the
// caller's environment it saw the caller's home, and there it detects Hermes
// (a config.yaml in the Hermes home) and OpenClaw (~/.openclaw/openclaw.json
// or ~/.nemoclaw). Both take skills and agents at global scope only, so a
// project-scope install or gather here also linked items into the real
// ~/.hermes or ~/.openclaw (#1071). pi's agents are global only too, and go to
// $PI_CODING_AGENT_DIR when it is set. So both spawn with a home made once for
// this file, as the file's other spawns do with a fixture home: HERMES_HOME is
// read before the home on every platform, LOCALAPPDATA is Hermes's win32
// default, and without PI_CODING_AGENT_DIR pi's directory is under the home.
// That list of variables is SANDBOX_SET and SANDBOX_UNSET in ./sandbox-env.js,
// which tools/sandbox-env.sh mirrors for a probe run by hand.
// RUN_HOME is made once, at module scope, and a top-level after() removes it.
//
// STARTUP_HOMES are the homes this process started with, read before RUN_HOME
// exists. The #1071 describe's arms stand in for the caller from a before(),
// after anything taken at load time, so a RUN_HOME or a runEnv() value taken
// from the caller's home at load would pass them on a machine without Hermes
// or OpenClaw. A test there checks runEnv() names none of these (#1073 review
// round 1, D1).
const STARTUP_HOMES = new Set(
  [homedir(), process.env.HOME, process.env.USERPROFILE, process.env.HERMES_HOME, resolveHermesHome(), resolve(homedir(), '.hermes')]
    .filter(Boolean)
    .flatMap((homePath) => {
      const absolute = resolve(homePath);
      try { return [absolute, realpathSync(absolute)]; } catch { return [absolute]; }
    }),
);
const RUN_HOME = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-run-home-')));
after(() => rmTree(RUN_HOME));

/** The caller's environment with every home variable pinned to RUN_HOME (#1071). */
function runEnv() {
  return sandboxEnv(RUN_HOME);
}

function run(args) {
  return execSync(`${CLI} ${args}`, { cwd: ROOT, env: runEnv(), encoding: 'utf8', timeout: 10000 });
}

/**
 * Run the CLI, capturing output even when it exits non-zero.
 *
 * run() uses execSync, which throws on a non-zero exit and leaves stdout on
 * err.stdout — where callers normally drop it. Since #439 `audit` exits 3 on
 * findings and 2 on a crash, so the audit assertions need the report regardless
 * of status; using run() there would let the first real finding take down the
 * whole block with an opaque error instead of a legible failure.
 *
 * run() itself is deliberately left throwing: the gather and scatter tests
 * below assert on that behaviour.
 *
 * @returns {{ stdout: string, status: number }}
 */
function runAllowFail(args) {
  try {
    const stdout = execSync(`${CLI} ${args}`, { cwd: ROOT, env: runEnv(), encoding: 'utf8', timeout: 10000 });
    return { stdout, status: 0 };
  } catch (err) {
    return { stdout: err.stdout ?? '', status: err.status ?? 1 };
  }
}

/**
 * Extract one framework's block from `audit` output (#373).
 *
 * Sections are a flush-left `<Framework>:` header followed by indented
 * `  OK|WARN|ERR  ...` entries, so the block runs to the next flush-left
 * line. Asserting against the whole output instead lets a passing sibling
 * section satisfy a match meant for this one.
 *
 * ANSI is stripped first: printAudit renders the header with chalk.bold and
 * the markers with colours, so under FORCE_COLOR the header arrives as
 * `\x1b[1mClaude Code:\x1b[22m`. Matching that literally would miss the
 * section and return '' -- which fails the OK assertion on a healthy repo
 * and, worse, makes the paired ERR check pass vacuously. Callers should
 * still assert the section is non-empty before asserting on its contents.
 */
function auditSection(out, framework) {
  // eslint-disable-next-line no-control-regex
  const lines = out.replace(/\x1b\[[0-9;]*m/g, '').split('\n');
  const start = lines.findIndex((line) => line.trim() === `${framework}:`);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\S/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

/**
 * Collect the lines reporter.warn() emits while `fn` runs (#607).
 *
 * warn() writes through console.log, so this stubs it for the duration and
 * restores it in a finally — a throw inside `fn` must not leave the suite with
 * a swallowed console.
 *
 * ANSI is stripped because warn() colours through chalk and FORCE_COLOR is set
 * in this environment, so the lines arrive wrapped in escape codes. Matching
 * them literally would miss every time and, worse, make an "expected no
 * warnings" assertion pass for the wrong reason.
 *
 * @param {() => void} fn
 * @returns {string[]} One trimmed, ANSI-free line per console.log call.
 */
function captureWarnings(fn) {
  const originalLog = console.log;
  const lines = [];
  console.log = (...args) => { lines.push(args.join(' ')); };
  try {
    fn();
  } finally {
    console.log = originalLog;
  }
  // eslint-disable-next-line no-control-regex
  return lines.map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim());
}

/**
 * Async sibling of captureWarnings, for the orchestrators (#607).
 *
 * Separate rather than making captureWarnings await an optional promise: a
 * sync-looking helper that silently accepts an async callback restores
 * console.log before the callback finishes, losing exactly the output the test
 * is for.
 *
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<string[]>}
 */
async function captureWarningsAsync(fn) {
  const originalLog = console.log;
  const lines = [];
  console.log = (...args) => { lines.push(args.join(' ')); };
  try {
    await fn();
  } finally {
    console.log = originalLog;
  }
  // eslint-disable-next-line no-control-regex
  return lines.map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim());
}

// ── Registry-derived expectations (#307) ─────────────────────────
// Counts come from the registries at test runtime, so adding a skill,
// domain, agent, or team can never re-stale these fixtures. The CLI reads
// the same registries; these tests assert the parse/format pipe, and the
// disk==registry sync is enforced separately by validate-integrity.sh.
import * as yamlLib from 'js-yaml';
const skillsReg = yamlLib.load(readFileSync(resolve(ROOT, 'skills/_registry.yml'), 'utf8'));
const agentsReg = yamlLib.load(readFileSync(resolve(ROOT, 'agents/_registry.yml'), 'utf8'));
const teamsReg = yamlLib.load(readFileSync(resolve(ROOT, 'teams/_registry.yml'), 'utf8'));
const EXPECT = {
  domains: Object.keys(skillsReg.domains).length,
  domainSkills: (d) => skillsReg.domains[d].skills.length,
  agents: agentsReg.total_agents,
  teams: teamsReg.total_teams,
};

// ── Registry loading ─────────────────────────────────────────────

describe('registry', () => {
  it('list shows the registry domain count', () => {
    const out = run('list --domains');
    assert.match(out, new RegExp(`${EXPECT.domains} domains`));
  });

  it('list --domain r-packages shows the registry skill count', () => {
    const out = run('list --domain r-packages');
    assert.match(out, new RegExp(`${EXPECT.domainSkills('r-packages')} skills`));
  });

  it('list --agents shows the registry agent count', () => {
    const out = run('list --agents');
    assert.match(out, new RegExp(`${EXPECT.agents} agents`));
  });

  it('list --teams shows the registry team count', () => {
    const out = run('list --teams');
    assert.match(out, new RegExp(`${EXPECT.teams} teams`));
  });
});

// ── Search ───────────────────────────────────────────────────────

describe('search', () => {
  it('finds skills by keyword', () => {
    const out = run('search docker');
    assert.match(out, /result\(s\) for "docker"/);
    assert.match(out, /create-r-dockerfile/);
  });

  it('finds agents by keyword', () => {
    const out = run('search "security"');
    assert.match(out, /security-analyst/);
  });

  it('returns 0 results for nonsense', () => {
    const out = run('search "xyzzy-nonexistent-12345"');
    assert.match(out, /0 result/);
  });
});

// ── Detection ────────────────────────────────────────────────────

describe('detect', () => {
  it('detects Universal and Claude Code', () => {
    const out = run('detect');
    assert.match(out, /Universal/);
    assert.match(out, /Claude Code/);
  });
});

// ── run() and runAllowFail() spawn with a home of their own (#1071) ──
//
// The caller's home variables point at a fixture home holding a Hermes home,
// an OpenClaw config and a pi agent directory, and the arms ask the CLI what
// it sees. The control spawns with the caller's environment and must see all
// three, so the other arms cannot pass because the fixture went unseen. pi
// marks no project from its agent directory, so its arm asks for -g: a dry run
// names the path it would write, and writes nothing. The detect arms see a
// spawn's HERMES_HOME only where that home holds a config.yaml, so a spawn
// given the caller's HERMES_HOME would pass them on a machine without Hermes;
// a -f hermes dry run needs no detection and names the path under the spawn's
// own HERMES_HOME on any home (#1074, C1). The first test checks runEnv()
// itself against STARTUP_HOMES, which the arms cannot see.
describe('run() and runAllowFail() spawn with a home of their own (#1071)', () => {
  // The variables runEnv() pins or removes, saved and restored around the
  // fixture. The first test below still names each one and its value, so it
  // pins the list rather than reading it back.
  const KEYS = SANDBOX_KEYS;
  const PI_DRY_RUN = 'install commit-changes -f pi -g --dry-run';
  const HERMES_DRY_RUN = 'install commit-changes -f hermes -g --dry-run';
  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
  const piLine = (agentDir) => `  + commit-changes [pi] ${resolve(agentDir, 'skills/commit-changes')}`;
  const hermesLine = (hermesHome) => `  + commit-changes [hermes] ${resolve(hermesHome, 'skills/git/commit-changes')}`;
  const saved = {};
  let tmpRoot;
  let callerHome;

  /** The CLI spawned with the caller's environment, as run() did before #1071. */
  function spawnAsCaller(args) {
    return stripAnsi(execSync(`${CLI} ${args}`, { cwd: ROOT, encoding: 'utf8', timeout: 10000 }));
  }

  before(() => {
    // Saved first: after() runs even when before() throws, and restores from
    // whatever was saved, so a key saved late would be deleted.
    for (const key of KEYS) saved[key] = process.env[key];
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-1071-')));
    callerHome = resolve(tmpRoot, 'home');
    mkdirSync(resolve(callerHome, '.hermes'), { recursive: true });
    writeFileSync(resolve(callerHome, '.hermes/config.yaml'), '');
    mkdirSync(resolve(callerHome, '.openclaw'), { recursive: true });
    writeFileSync(resolve(callerHome, '.openclaw/openclaw.json'), '{}\n');
    mkdirSync(resolve(callerHome, 'pi-agent'), { recursive: true });
    process.env.HOME = callerHome;
    process.env.USERPROFILE = callerHome;
    process.env.HERMES_HOME = resolve(callerHome, '.hermes');
    process.env.PI_CODING_AGENT_DIR = resolve(callerHome, 'pi-agent');
    // Set, not removed, so the check that runEnv() removes it has something to remove.
    process.env.LOCALAPPDATA = resolve(callerHome, 'AppData/Local');
  });

  after(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    rmTree(tmpRoot);
  });

  it('runEnv() points every home variable at RUN_HOME, which is none of the homes this process started with', () => {
    // By spelling after resolve(), so a trailing slash does not hide a startup
    // home, and by device and inode, so a symlink to one does not either (#1074,
    // C3). An inode of 0 means the filesystem does not report one; there the
    // spelling is the only comparison left.
    assert.ok(!STARTUP_HOMES.has(resolve(RUN_HOME)), `RUN_HOME is a home this process started with: ${RUN_HOME}`);
    const runHomeId = statSync(RUN_HOME, { bigint: true });
    for (const startupHome of STARTUP_HOMES) {
      let startupId;
      try { startupId = statSync(startupHome, { bigint: true }); } catch { continue; }
      if (startupId.ino === 0n || runHomeId.ino === 0n) continue;
      assert.ok(startupId.dev !== runHomeId.dev || startupId.ino !== runHomeId.ino,
        `RUN_HOME ${RUN_HOME} is the directory this process started with as ${startupHome}`);
    }
    const env = runEnv();
    assert.equal(env.HOME, RUN_HOME);
    assert.equal(env.USERPROFILE, RUN_HOME);
    assert.equal(env.HERMES_HOME, resolve(RUN_HOME, '.hermes'));
    assert.equal(env.LOCALAPPDATA, undefined);
    assert.equal(env.PI_CODING_AGENT_DIR, undefined);
  });

  it('control: a spawn with the caller\'s environment sees the fixture\'s Hermes, OpenClaw and pi directory', () => {
    const detected = spawnAsCaller('detect');
    assert.match(detected, /Hermes Agent/, detected);
    assert.match(detected, /OpenClaw\/NemoClaw/, detected);
    const dryRun = spawnAsCaller(PI_DRY_RUN);
    assert.ok(dryRun.split('\n').includes(piLine(resolve(callerHome, 'pi-agent'))), dryRun);
  });

  it('run() detects neither Hermes nor OpenClaw', () => {
    const out = stripAnsi(run('detect'));
    assert.doesNotMatch(out, /Hermes Agent/, out);
    assert.doesNotMatch(out, /OpenClaw\/NemoClaw/, out);
  });

  it('runAllowFail() detects neither Hermes nor OpenClaw', () => {
    const { stdout, status } = runAllowFail('detect');
    const out = stripAnsi(stdout);
    assert.equal(status, 0, out);
    assert.doesNotMatch(out, /Hermes Agent/, out);
    assert.doesNotMatch(out, /OpenClaw\/NemoClaw/, out);
  });

  it('run() puts pi\'s global directory under its own home', () => {
    const out = stripAnsi(run(PI_DRY_RUN));
    assert.ok(out.split('\n').includes(piLine(resolve(RUN_HOME, '.pi/agent'))), out);
  });

  it('runAllowFail() puts pi\'s global directory under its own home', () => {
    const { stdout, status } = runAllowFail(PI_DRY_RUN);
    const out = stripAnsi(stdout);
    assert.equal(status, 0, out);
    assert.ok(out.split('\n').includes(piLine(resolve(RUN_HOME, '.pi/agent'))), out);
  });

  it('run() names a Hermes path under its own home', () => {
    const out = stripAnsi(run(HERMES_DRY_RUN));
    assert.ok(out.split('\n').includes(hermesLine(resolve(RUN_HOME, '.hermes'))), out);
  });

  it('runAllowFail() names a Hermes path under its own home', () => {
    const { stdout, status } = runAllowFail(HERMES_DRY_RUN);
    const out = stripAnsi(stdout);
    assert.equal(status, 0, out);
    assert.ok(out.split('\n').includes(hermesLine(resolve(RUN_HOME, '.hermes'))), out);
  });
});

// ── Install / Uninstall ──────────────────────────────────────────

describe('install', () => {
  const testSkillDir = resolve(ROOT, '.agents/skills/commit-changes');

  after(() => {
    // Clean up
    try { rmSync(resolve(ROOT, '.agents/skills/commit-changes')); } catch {}
    try { rmSync(resolve(ROOT, '.agents/skills'), { recursive: true }); } catch {}
    try { rmSync(resolve(ROOT, '.agents'), { recursive: true }); } catch {}
    // Restore claude symlink if removed
    if (!existsSync(resolve(ROOT, '.claude/skills/commit-changes'))) {
      try {
        execSync(`ln -s ../../skills/commit-changes .claude/skills/commit-changes`, { cwd: ROOT });
      } catch {}
    }
  });

  it('dry-run does not create files', () => {
    const out = run('install commit-changes --dry-run');
    assert.match(out, /DRY RUN/);
    assert.match(out, /installed/);
  });

  it('installs a skill to .agents/skills/', () => {
    run('install commit-changes');
    assert.ok(existsSync(testSkillDir), '.agents/skills/commit-changes should exist');
  });

  it('skips already installed', () => {
    const out = run('install commit-changes');
    assert.match(out, /skipped/);
  });

  it('uninstalls from .agents/skills/', () => {
    run('uninstall commit-changes');
    assert.ok(!existsSync(testSkillDir), 'should be removed');
  });

  it('domain install resolves all skills', () => {
    const out = run('install --domain git --dry-run');
    assert.match(out, new RegExp(`${EXPECT.domainSkills('git')} item\\(s\\)`));
  });

  it('agent install with --with-deps includes skills', () => {
    // one item for the agent itself plus one per registry-listed skill
    const rDev = agentsReg.agents.find((a) => a.id === 'r-developer');
    const out = run('install --agent r-developer --with-deps --dry-run');
    assert.match(out, new RegExp(`${1 + rDev.skills.length} item\\(s\\)`));
  });

  it('team install warns for unsupported content type', () => {
    const out = run('install --team r-package-review --dry-run');
    // Universal adapter skips teams silently, Claude Code handles it
    assert.match(out, /claude-code/);
  });
});

// ── Audit ────────────────────────────────────────────────────────

describe('audit', () => {
  // One spawn shared by every output assertion below. `audit` takes ~3-9s on
  // a WSL/NTFS checkout against run()'s 10s execSync cap, so giving each
  // assertion its own subprocess made the suite flake on ETIMEDOUT -- and
  // package.json wires this file as prepublishOnly, so a flake blocks release.
  let out;
  before(() => {
    ({ stdout: out } = runAllowFail('audit'));
  });

  it('reports Claude Code health', () => {
    assert.match(out, /Claude Code/);
    assert.match(out, /skills installed/);
  });

  // The assertion above passed for weeks while the Claude Code audit was
  // crashing (#365): `/Claude Code/` matches only the section header, and
  // `/skills installed/` is satisfied by the Universal (.agents/) section
  // printed above it. The three below close that gap (#373). They matter
  // because auditAll() converts an adapter throw into an errors[] entry
  // (cli/lib/installer.js) and the command still exits 0 — the printed
  // output is the only signal a failure happened at all.

  it('reports no adapter failure for any framework', () => {
    assert.doesNotMatch(out, /Audit failed/);
  });

  it('reports installed skills inside the Claude Code section', () => {
    const section = auditSection(out, 'Claude Code');
    // Guard first: an empty section would make the ERR check below pass
    // vacuously, which is the same class of false green this test exists
    // to remove.
    assert.notEqual(section, '', 'no Claude Code section found in audit output');
    assert.match(section, /^\s+OK\s+\d+ skills installed$/m);
    assert.doesNotMatch(section, /ERR/);
  });

  it('audits the claude-code adapter directly without throwing', async () => {
    const result = await new ClaudeCodeAdapter().audit(ROOT, 'project');
    assert.deepEqual(result.errors, []);
    assert.ok(result.ok.some((line) => /skills installed/.test(line)));
  });

});

// ── auditAll: crash vs finding (#439) ────────────────────────────
//
// A crash and a finding reach printAudit() with the same shape — same keys,
// same types, same framework name — so the only way to tell them apart used to
// be the `Audit failed: ` prefix on the message. That is a stdout grep moved
// into the data structure, which is the fragility that killed B11 (#443).
//
// The distinction is not cosmetic. A finding means the adapter ran and reported
// something; a crash means it produced no verdict at all, so `ok` is empty and a
// wholly broken install audits as "nothing installed, nothing wrong" — which is
// how #365 survived three weeks. auditAll() now records that structurally.

describe('auditAll marks crashes structurally (#439)', () => {
  class ThrowingAdapter {
    static displayName = 'Throwing';
    async audit() { throw new Error('boom'); }
  }
  class FindingAdapter {
    static displayName = 'Finding';
    async audit() {
      return { framework: 'Finding', ok: [], warnings: [], errors: ['1 broken skill symlinks'] };
    }
  }
  class CleanAdapter {
    static displayName = 'Clean';
    async audit() {
      return { framework: 'Clean', ok: ['2 skills installed'], warnings: [], errors: [] };
    }
  }

  it('flags a thrown audit as crashed and carries the original error', async () => {
    const [entry] = await auditAll([new ThrowingAdapter()], ROOT, 'project');
    assert.equal(entry.crashed, true);
    assert.equal(entry.framework, 'Throwing');
    assert.match(entry.errors[0], /Audit failed: boom/);
    assert.ok(entry.error instanceof Error, 'the original throw should be carried');
  });

  it('does not flag an adapter that reported findings without throwing', async () => {
    const [entry] = await auditAll([new FindingAdapter()], ROOT, 'project');
    assert.equal(entry.crashed, false);
    assert.deepEqual(entry.errors, ['1 broken skill symlinks']);
  });

  it('separates crash from finding without matching on message text', async () => {
    const results = await auditAll(
      [new ThrowingAdapter(), new FindingAdapter(), new CleanAdapter()], ROOT, 'project');
    assert.deepEqual(results.map((r) => r.crashed), [true, false, false]);
    // Both the crash and the finding have a non-empty errors[]. That is exactly
    // why errors.length cannot be the discriminator and the flag has to exist.
    assert.deepEqual(results.map((r) => r.errors.length > 0), [true, true, false]);
  });

  it('sets crashed on every entry, so consumers need no undefined check', async () => {
    const results = await auditAll(
      [new CleanAdapter(), new ThrowingAdapter()], ROOT, 'project');
    assert.deepEqual(results.map((r) => Object.hasOwn(r, 'crashed')), [true, true]);
  });
});

describe('auditExitCode (#439)', () => {
  const entry = (over = {}) => (
    { framework: 'X', ok: [], warnings: [], errors: [], crashed: false, ...over });

  it('pins the numeric contract', () => {
    // Deliberately literal. Asserting via AUDIT_EXIT everywhere would let a
    // renumbering pass silently, and these codes are a public contract the
    // moment they ship in a released CLI.
    assert.deepEqual(AUDIT_EXIT, { CLEAN: 0, CRASHED: 2, FINDINGS: 3 });
  });

  it('is CLEAN for a healthy audit', () => {
    assert.equal(auditExitCode([entry({ ok: ['2 skills installed'] })]), AUDIT_EXIT.CLEAN);
  });

  it('is FINDINGS when an adapter reported errors', () => {
    assert.equal(
      auditExitCode([entry({ errors: ['1 broken skill symlinks'] })]), AUDIT_EXIT.FINDINGS);
  });

  it('is CRASHED when an adapter threw', () => {
    assert.equal(
      auditExitCode([entry({ crashed: true, errors: ['Audit failed: boom'] })]),
      AUDIT_EXIT.CRASHED);
  });

  it('ranks a crash above a finding', () => {
    // A finding is a completed audit that found something; a crash means that
    // framework produced no verdict at all, so it is the more urgent report.
    assert.equal(auditExitCode([
      entry({ errors: ['1 broken skill symlinks'] }),
      entry({ crashed: true, errors: ['Audit failed: boom'] }),
    ]), AUDIT_EXIT.CRASHED);
  });

  it('never fails on warnings alone', () => {
    // Warnings describe ordinary states ("No Copilot skills installed"), so
    // failing on them would make a machine with one framework installed exit
    // non-zero for every other adapter.
    assert.equal(
      auditExitCode([entry({ warnings: ['No Copilot skills installed'] })]), AUDIT_EXIT.CLEAN);
  });

  it('is CLEAN for an empty result set', () => {
    // "Nothing detected" is surfaced by the command as a warning rather than a
    // failure — a fresh clone with nothing installed yet is legitimate.
    assert.equal(auditExitCode([]), AUDIT_EXIT.CLEAN);
  });

  it('never returns 1, which is reserved for usage and loader errors', () => {
    // getContext() exits 1 for an undetectable root and unknown --framework, and
    // node exits 1 with ERR_MODULE_NOT_FOUND when deps are missing. Colliding
    // with that is what made B11 unfixable (#443).
    const shapes = [
      [],
      [entry()],
      [entry({ errors: ['e'] })],
      [entry({ crashed: true })],
      [entry({ warnings: ['w'] })],
      [entry({ crashed: true }), entry({ errors: ['e'] })],
    ];
    for (const shape of shapes) assert.notEqual(auditExitCode(shape), 1);
  });
});

// ── chalk fallback (#455) ────────────────────────────────────────
//
// The old fallback was `new Proxy({}, { get: () => identity })`, which satisfies
// the direct styles and breaks the factories: chalk.hex('#FF6B35') returned the
// STRING '#FF6B35', and calling it threw. Because every palette here is built
// from chalk.hex(...) at module load (campfire-reporter.js, tui.js,
// pixel-renderer.js), a chalk that failed to import took the CLI down at import
// time rather than degrading to plain text.
//
// These assert the three call shapes the CLI actually uses, plus the two traps
// that make a naive stub wrong.

describe('chalk fallback stub (#455)', () => {
  const chalk = makeChalkStub();

  it('passes text through a direct style', () => {
    assert.equal(chalk.dim('x'), 'x');
    assert.equal(chalk.red('x'), 'x');
  });

  it('returns a callable from a factory, not a string', () => {
    // The exact defect: this used to be the string '#FF6B35'.
    assert.equal(typeof chalk.hex('#FF6B35'), 'function');
    assert.equal(chalk.hex('#FF6B35')('flame'), 'flame');
    assert.equal(chalk.bgHex('#FFB347')('bg'), 'bg');
    assert.equal(chalk.rgb(1, 2, 3)('x'), 'x');
  });

  it('covers the underline* factories chalk 6 added', () => {
    // A factory list written from memory omits these, which reintroduces the
    // bug for exactly these names.
    assert.equal(chalk.underlineHex('#fff')('x'), 'x');
    assert.equal(chalk.underlineRgb(1, 2, 3)('x'), 'x');
    assert.equal(chalk.underlineAnsi256(42)('x'), 'x');
  });

  it('chains', () => {
    assert.equal(chalk.bold.cyan('x'), 'x');
    assert.equal(chalk.bold.underline.red('x'), 'x');
  });

  it('reports level 0 so the pixel-art gate stays closed', () => {
    // pixel-renderer.js gates canRenderPixelArt() on `level >= 1`. A stub means
    // no colour support, so 0 is the truthful answer.
    assert.equal(chalk.level, 0);
    assert.equal(chalk.level >= 1, false);
  });

  it('is not a thenable', async () => {
    // A stub that answers every property with a function makes `await chalk`
    // hang forever: the runtime calls .then and waits for a callback that is
    // never invoked. Guard with a race so a regression fails instead of hanging
    // the whole suite.
    const settled = await Promise.race([
      Promise.resolve(chalk).then(() => 'settled'),
      new Promise((r) => setTimeout(() => r('HUNG'), 500)),
    ]);
    assert.equal(settled, 'settled');
  });
});

// ── universal detection is a deliberate constant (#457) ──────────

describe('universal framework detection (#457)', () => {
  let tmpDir;

  before(() => {
    tmpDir = mkdtempSync(resolve(tmpdir(), 'almanac-detect-'));
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects universal in a directory with no .agents/', () => {
    // `.agents/skills/` is the cross-client interoperability path, so universal
    // is always an eligible install target. The rule used to express this as
    // `existsSync(...) || true`, which is unconditionally true — the existsSync
    // was dead code that read like a condition (#457).
    assert.equal(existsSync(resolve(tmpDir, '.agents')), false, 'fixture must have no .agents/');
    const ids = detectFrameworks(tmpDir).map((d) => d.id);
    assert.ok(ids.includes('universal'), 'universal should always be detected');
  });

  it('does not detect a framework whose marker is absent', () => {
    // The control. Without this, a detector that returned every rule would
    // satisfy the assertion above while being completely broken.
    const ids = detectFrameworks(tmpDir).map((d) => d.id);
    assert.ok(!ids.includes('claude-code'), 'claude-code has no .claude/ here');
    assert.ok(!ids.includes('cursor'), 'cursor has no .cursor/ here');
  });
});

// ── hermes home resolution (#604) ───────────────────────────────
//
// detect() and both adapter bases used to hardcode homedir()/.hermes. A
// Windows-native Hermes install lives at %LOCALAPPDATA%\hermes, and every
// platform honors $HERMES_HOME — the adapter saw neither, and only a manual
// directory junction made detection fire. These tests pin the resolution
// order so a revert to the hardcoded path fails: the env-home case would
// return homedir()/.hermes instead of the fixture, and the win32 case would
// never reach the LOCALAPPDATA default.
describe('resolveHermesHome (#604)', () => {
  let tmpRoot;
  let savedHermesHome;
  let savedLocalAppData;

  before(() => {
    tmpRoot = mkdtempSync(resolve(tmpdir(), 'almanac-hermes-home-'));
    savedHermesHome = process.env.HERMES_HOME;
    savedLocalAppData = process.env.LOCALAPPDATA;
  });

  after(() => {
    if (savedHermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = savedHermesHome;
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('prefers $HERMES_HOME over every other location', () => {
    const envHome = resolve(tmpRoot, 'env-home');
    mkdirSync(envHome, { recursive: true });
    process.env.HERMES_HOME = envHome;
    assert.equal(resolveHermesHome(), envHome);
  });

  // #611: the test above builds its fixture with resolve(), and resolve() is
  // idempotent on its own output, so it passes byte-identically whether tier 1
  // returns the value raw or normalizes it. Being absolute is NOT on its own
  // enough to make it blind — resolve('/x/') is '/x' and resolve('/a/../b') is
  // '/b' — it is being normalized-absolute that does.
  //
  // Of the four tests below, TWO discriminate the fix from the bug: the
  // relative case and the whitespace case. The empty-string case is green on
  // the pre-#611 body too, since '' is falsy and already fell through; it is
  // kept as a pin against a future rewrite to `fromEnv !== undefined`, not
  // counted as evidence. The padded case covers the half of the whitespace
  // decision the docstring promises and neither recorded mutant reached.
  //
  // The contract under test is the return SHAPE — always normalized-absolute —
  // not cwd-independence, which a relative $HERMES_HOME cannot have and which
  // this fix does not claim to give it.
  it('resolves a relative HERMES_HOME to an absolute path', () => {
    delete process.env.LOCALAPPDATA; // keep the win32 probe out of the answer
    process.env.HERMES_HOME = 'relative-hermes-home';
    const got = resolveHermesHome();
    // Fails on the pre-#611 body, which returned 'relative-hermes-home' raw.
    assert.ok(isAbsolute(got), `expected an absolute path, got ${JSON.stringify(got)}`);
    assert.equal(got, resolve('relative-hermes-home'));
  });

  it('does not trim the value it uses, only the value it tests for emptiness', () => {
    delete process.env.LOCALAPPDATA;
    // The docstring promises a path with a leading or trailing space survives
    // byte-for-byte, and nothing tested it: every other tier-1 fixture in this
    // file is whitespace-free, so `return resolve(fromEnv.trim())` passed the
    // entire suite while breaking exactly this. Tier 1 does no existence check,
    // so the directory need not exist.
    process.env.HERMES_HOME = ' padded-hermes-home';
    assert.equal(resolveHermesHome(), resolve(' padded-hermes-home'));
  });

  it('treats an empty HERMES_HOME as unset', () => {
    delete process.env.LOCALAPPDATA;
    process.env.HERMES_HOME = '';
    assert.equal(resolveHermesHome(), resolve(homedir(), '.hermes'));
  });

  it('treats a whitespace-only HERMES_HOME as unset, not as a directory named " "', () => {
    delete process.env.LOCALAPPDATA;
    process.env.HERMES_HOME = '   ';
    // Without the trim test this returns resolve('   ') — cwd + a directory
    // literally named three spaces. The decision is recorded in the module's
    // @returns docstring: the is-it-set test ignores whitespace, the value
    // that is USED is never trimmed.
    assert.equal(resolveHermesHome(), resolve(homedir(), '.hermes'));
  });

  it('falls back to ~/.hermes when HERMES_HOME is unset', () => {
    delete process.env.HERMES_HOME;
    delete process.env.LOCALAPPDATA; // keep the win32 probe out of the fallback
    // Pure path arithmetic — the fallback never checks existence, so the WSL
    // path (~/.hermes inside a WSL home) keeps working with no extra logic.
    assert.equal(resolveHermesHome(), resolve(homedir(), '.hermes'));
  });

  it('on win32, uses %LOCALAPPDATA%\\hermes when its config.yaml exists',
    { skip: process.platform !== 'win32' && 'win32-only branch' }, () => {
      delete process.env.HERMES_HOME;
      const localAppData = resolve(tmpRoot, 'lad');
      const winHome = resolve(localAppData, 'hermes');
      mkdirSync(winHome, { recursive: true });
      writeFileSync(resolve(winHome, 'config.yaml'), '# fixture');
      process.env.LOCALAPPDATA = localAppData;
      assert.equal(resolveHermesHome(), winHome);
    });

  it('on win32, skips the %LOCALAPPDATA% default when it has no config.yaml',
    { skip: process.platform !== 'win32' && 'win32-only branch' }, () => {
      delete process.env.HERMES_HOME;
      const localAppData = resolve(tmpRoot, 'lad-empty');
      mkdirSync(resolve(localAppData, 'hermes'), { recursive: true });
      process.env.LOCALAPPDATA = localAppData;
      // An empty leftover dir must not claim detection; the fallback applies.
      assert.equal(resolveHermesHome(), resolve(homedir(), '.hermes'));
    });
});

// The block above proves the resolver. This one proves the DETECTOR CALLS it,
// and the two are not interchangeable: with only the unit tests present,
// reverting cli/lib/detector.js and cli/adapters/hermes.js to their pre-#604
// `homedir()` form leaves the entire suite green — measured, not assumed. That
// is the "logic covered, but nothing sees whether the caller invokes it" shape
// #439 was closed to prevent, in this same file.
//
// Deliberately platform-independent: both cases route through HERMES_HOME, so
// tier 1 short-circuits before homedir() is consulted and nothing depends on
// $HOME steering os.homedir() — which it does not do on win32, the whole point
// of #604. A real ~/.hermes on the dev box therefore cannot reach either case.
describe('detectFrameworks resolves the Hermes home (#604)', () => {
  let tmpRoot;
  let projectDir;
  let savedHermesHome;
  let savedLocalAppData;

  const hermesDetected = () => detectFrameworks(projectDir).map((d) => d.id).includes('hermes');

  before(() => {
    tmpRoot = mkdtempSync(resolve(tmpdir(), 'almanac-hermes-detect-'));
    // Empty project dir: no project-scope rule can fire, so `hermes` in the
    // result can only have come from the global rule under test.
    projectDir = resolve(tmpRoot, 'project');
    mkdirSync(projectDir, { recursive: true });
    savedHermesHome = process.env.HERMES_HOME;
    savedLocalAppData = process.env.LOCALAPPDATA;
    delete process.env.LOCALAPPDATA;
  });

  after(() => {
    if (savedHermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = savedHermesHome;
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('detects a Hermes home reachable only through $HERMES_HOME', () => {
    const envHome = resolve(tmpRoot, 'env-home');
    mkdirSync(envHome, { recursive: true });
    writeFileSync(resolve(envHome, 'config.yaml'), '# fixture');
    process.env.HERMES_HOME = envHome;
    // Pre-#604 this read homedir()/.hermes, which cannot see envHome.
    assert.equal(hermesDetected(), true);
  });

  it('does not detect a $HERMES_HOME without a config.yaml', () => {
    const bare = resolve(tmpRoot, 'bare-home');
    mkdirSync(bare, { recursive: true });
    process.env.HERMES_HOME = bare;
    // The control: without it, a detector that returned hermes unconditionally
    // would satisfy the case above.
    assert.equal(hermesDetected(), false);
  });
});

// ── pi agent directory and project detection (#1006) ────────────
//
// pi resolves its agent directory as getAgentDir() does in pi 1.4.0
// (dist/config.js): $PI_CODING_AGENT_DIR when non-empty, through normalizePath
// (win32 shell paths, ~ and ~/, file:// URLs), else <home>/.pi/agent. Each case
// below is one branch of that rule; a resolver that disagreed with pi would
// install global skills where pi never looks.
describe('resolvePiAgentDir (#1006)', () => {
  let tmpRoot;
  const saved = {};

  before(() => {
    tmpRoot = mkdtempSync(resolve(tmpdir(), 'almanac-pi-agent-dir-'));
    for (const key of ['PI_CODING_AGENT_DIR', 'HOME', 'USERPROFILE']) saved[key] = process.env[key];
    process.env.HOME = resolve(tmpRoot, 'home');
    process.env.USERPROFILE = resolve(tmpRoot, 'home');
  });

  after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmTree(tmpRoot);
  });

  it('falls back to <home>/.pi/agent when PI_CODING_AGENT_DIR is unset', () => {
    delete process.env.PI_CODING_AGENT_DIR;
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(tmpRoot, 'home', '.pi', 'agent'));
  });

  it('treats an empty PI_CODING_AGENT_DIR as unset', () => {
    process.env.PI_CODING_AGENT_DIR = '';
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(tmpRoot, 'home', '.pi', 'agent'));
  });

  it('uses $PI_CODING_AGENT_DIR, outside the home directory', () => {
    const elsewhere = resolve(tmpRoot, 'elsewhere', 'agent');
    process.env.PI_CODING_AGENT_DIR = elsewhere;
    assert.equal(piAgentDir.resolvePiAgentDir(), elsewhere);
  });

  it('expands ~ and ~/ against the home directory, as pi does', () => {
    process.env.PI_CODING_AGENT_DIR = '~';
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(tmpRoot, 'home'));
    process.env.PI_CODING_AGENT_DIR = '~/pi-agent';
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(tmpRoot, 'home', 'pi-agent'));
  });

  it('resolves a relative value against the working directory, and normalizes an absolute one', () => {
    process.env.PI_CODING_AGENT_DIR = 'relative-pi-agent';
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(process.cwd(), 'relative-pi-agent'));
    process.env.PI_CODING_AGENT_DIR = resolve(tmpRoot, 'a') + '/../b';
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(tmpRoot, 'b'));
  });

  it('keeps a whitespace-only value as a path, as pi does, unlike HERMES_HOME', () => {
    process.env.PI_CODING_AGENT_DIR = '   ';
    assert.equal(piAgentDir.resolvePiAgentDir(), resolve(process.cwd(), '   '));
  });

  it('turns a file:// URL into its path', () => {
    const target = resolve(tmpRoot, 'from-url');
    process.env.PI_CODING_AGENT_DIR = `file://${target}`;
    assert.equal(piAgentDir.resolvePiAgentDir(), target);
  });

  it('converts shell-style drive paths the way pi does on win32', () => {
    const convert = piAgentDir.normalizeWindowsShellPath;
    assert.equal(convert('/mnt/c/Users/me/agent'), 'C:\\Users\\me\\agent');
    assert.equal(convert('/c/agent'), 'C:\\agent');
    assert.equal(convert('/cygdrive/d'), 'D:\\');
    // Left alone: a UNC-style path, a native path, and a POSIX path whose first
    // segment is longer than one letter.
    assert.equal(convert('//server/share'), '//server/share');
    assert.equal(convert('C:\\agent'), 'C:\\agent');
    assert.equal(convert('/home/me'), '/home/me');
  });
});

describe('pi project detection (#1006)', () => {
  let tmpRoot;
  const saved = {};

  before(() => {
    tmpRoot = mkdtempSync(resolve(tmpdir(), 'almanac-pi-detect-'));
    for (const key of ['HOME', 'USERPROFILE']) saved[key] = process.env[key];
    process.env.HOME = resolve(tmpRoot, 'home');
    process.env.USERPROFILE = resolve(tmpRoot, 'home');
    mkdirSync(resolve(tmpRoot, 'home', '.pi', 'agent'), { recursive: true });
    mkdirSync(resolve(tmpRoot, 'pi-project', '.pi'), { recursive: true });
    mkdirSync(resolve(tmpRoot, 'plain-project'), { recursive: true });
  });

  after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmTree(tmpRoot);
  });

  const piDetected = (dir) => detectFrameworks(dir).some((d) => d.id === 'pi');

  it('detects a project that holds .pi/', () => {
    assert.equal(piDetected(resolve(tmpRoot, 'pi-project')), true);
  });

  it('does not detect a project without .pi/', () => {
    assert.equal(piDetected(resolve(tmpRoot, 'plain-project')), false);
  });

  it('does not take the home directory for a pi project: ~/.pi is pi\'s own agent directory', () => {
    // The control above shows the rule fires on .pi/; here .pi/ exists too, so
    // only the home-directory exclusion can make this false.
    assert.equal(existsSync(resolve(tmpRoot, 'home', '.pi')), true);
    assert.equal(piDetected(resolve(tmpRoot, 'home')), false);
  });

  // The two spellings below differ from the directory's own path, so an exact
  // string comparison would take the home directory for a project. The symlink
  // case is the one that needs the real-path comparison: resolve() alone strips
  // a trailing slash but does not follow a link (#1006, review round 1).
  const withHome = (value, body) => {
    const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    process.env.HOME = value;
    process.env.USERPROFILE = value;
    try {
      return body();
    } finally {
      for (const [key, saved] of Object.entries(before)) {
        if (saved === undefined) delete process.env[key];
        else process.env[key] = saved;
      }
    }
  };

  it('does not take the home directory for a pi project when $HOME is a symlink to it', () => {
    const homeLink = resolve(tmpRoot, 'home-link');
    symlinkSync(resolve(tmpRoot, 'home'), homeLink);
    assert.equal(withHome(homeLink, () => piDetected(resolve(tmpRoot, 'home'))), false);
  });

  it('does not take the home directory for a pi project when $HOME ends in a slash', () => {
    assert.equal(withHome(`${resolve(tmpRoot, 'home')}/`, () => piDetected(resolve(tmpRoot, 'home'))), false);
  });
});

describe('pi adapter, end to end (#1006)', () => {
  const cliEntry = resolve(ROOT, 'cli/index.js');
  let tmpRoot;
  let home;
  let agentDir;
  let env;

  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  const spawnCli = (args, cwd, envOverride = {}) => {
    const res = spawnSync(process.execPath, [cliEntry, ...args, '--source', ROOT], { cwd, env: { ...env, ...envOverride }, encoding: 'utf8', timeout: 20000 });
    assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
    return { status: res.status, stdout: stripAnsi(res.stdout), stderr: stripAnsi(res.stderr) };
  };

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-pi-e2e-')));
    home = resolve(tmpRoot, 'home');
    // Outside the home directory, so an install that ignored the variable and
    // fell back to ~/.pi/agent would land somewhere else.
    agentDir = resolve(tmpRoot, 'pi-agent');
    mkdirSync(resolve(home, '.pi', 'agent'), { recursive: true });
    env = { ...process.env, HOME: home, USERPROFILE: home, HERMES_HOME: resolve(home, '.hermes'), PI_CODING_AGENT_DIR: agentDir };
    delete env.LOCALAPPDATA;
  });

  after(() => rmTree(tmpRoot));

  it('a default install into a pi project links into both .pi/skills/ and .agents/skills/', () => {
    // pi loads a skill linked from one source into both folders once (measured
    // with pi 1.4.0); the overlap is documented, not avoided.
    const dir = resolve(tmpRoot, 'link-overlap');
    mkdirSync(resolve(dir, '.pi'), { recursive: true });
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    for (const base of ['.agents/skills', '.pi/skills']) {
      const link = resolve(dir, base, 'commit-changes');
      assert.equal(existsSync(link) && lstatSync(link).isSymbolicLink(), true, `${base}: no link\n${stdout}`);
      assert.equal(realpathSync(link), realpathSync(resolve(ROOT, 'skills/commit-changes')));
    }
  });

  it('-g installs into $PI_CODING_AGENT_DIR/skills/', () => {
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes', '-f', 'pi', '-g'], resolve(tmpRoot));
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const link = resolve(agentDir, 'skills/commit-changes');
    assert.equal(existsSync(link) && lstatSync(link).isSymbolicLink(), true, stdout);
    assert.equal(existsSync(resolve(home, '.pi/agent/skills/commit-changes')), false,
      'the install went to the default agent directory, not to $PI_CODING_AGENT_DIR');
    // audit names the directory it read, the one pi reads too.
    const audited = spawnCli(['audit', '-f', 'pi', '-g'], resolve(tmpRoot));
    assert.ok(audited.stdout.includes(`1 skills installed in ${resolve(agentDir, 'skills')}`), audited.stdout);
  });

  it('refuses project scope in the home directory, names -g, and writes nothing under ~/.pi/skills/', () => {
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes', '-f', 'pi'], home);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const target = resolve(home, '.pi/skills/commit-changes');
    assert.ok(stdout.split('\n').includes(
      `  = commit-changes [pi] ${target}  project scope in your home directory would write ~/.pi/skills/; ` +
      `install with -g for ${resolve(agentDir, 'skills')}`), stdout);
    assert.equal(existsSync(resolve(home, '.pi/skills')), false);
  });

  it('refuses project scope in the home directory when $HOME is a symlink to it', () => {
    const realHome = resolve(tmpRoot, 'real-home');
    const homeLink = resolve(tmpRoot, 'home-link');
    mkdirSync(resolve(realHome, '.pi', 'agent'), { recursive: true });
    symlinkSync(realHome, homeLink);
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes', '-f', 'pi'], realHome, { HOME: homeLink, USERPROFILE: homeLink });
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    assert.ok(stdout.includes('project scope in your home directory would write ~/.pi/skills/'), stdout);
    assert.equal(existsSync(resolve(realHome, '.pi/skills')), false);
  });

  it('still refuses, without naming a directory, when $PI_CODING_AGENT_DIR does not resolve', () => {
    // pi rejects a file:// URL with a remote host too. Project scope never reads
    // the variable, so the refusal must not become a failure (#1006, review round 1).
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes', '-f', 'pi'], home, { PI_CODING_AGENT_DIR: 'file://host/pi-agent' });
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const target = resolve(home, '.pi/skills/commit-changes');
    assert.ok(stdout.split('\n').includes(
      `  = commit-changes [pi] ${target}  project scope in your home directory would write ~/.pi/skills/; install with -g`), stdout);
    assert.equal(existsSync(resolve(home, '.pi/skills')), false);
  });

  it('installs an agent globally under --scope project, says so, and writes nothing under <project>/.pi/ (#1007)', () => {
    const dir = resolve(tmpRoot, 'agent-scope');
    mkdirSync(resolve(dir, '.pi'), { recursive: true });
    const { status, stdout, stderr } = spawnCli(['install', '--agent', 'code-reviewer', '--scope', 'project', '-f', 'pi'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    assert.ok(`${stdout}\n${stderr}`.includes('Pi Coding Agent is global-only; --scope project ignored (installing to global).'), `${stdout}\n${stderr}`);
    assert.deepEqual(readdirSync(resolve(dir, '.pi')), []);
    assert.equal(existsSync(resolve(agentDir, 'agents/code-reviewer.md')), true, stdout);
  });
});

// ── pi agents (#1007) ────────────────────────────────────────────
//
// pi has no built-in agent loader; its example subagent extension reads
// <agent-dir>/agents/*.md and hands an agent's `tools` to `pi --tools` and its
// `model` to `pi --model`. So the adapter generates the file: Claude Code tool
// names become pi's built-ins, a tool with no built-in is dropped, and `model`
// is left out. The file is owned through a sidecar marker like a copy, and a
// link at the path is never touched. In-process, against a fixture content root.
describe('pi agents (#1007)', () => {
  let tmpRoot;
  let src;
  let agentDir;
  const saved = {};
  const agentsBase = () => resolve(agentDir, 'agents');
  const agentFile = (id) => resolve(agentsBase(), `${id}.md`);
  const sidecar = (id) => resolve(agentsBase(), `.${id}.md.agent-almanac-copy.json`);
  const item = (id) => ({ type: 'agent', id, sourcePath: resolve(src, 'agents', `${id}.md`) });
  const install = (id, extra = {}) => new PiAdapter().install(item(id), tmpRoot, 'global', { almanacRoot: src, ...extra });
  const uninstall = (id) => new PiAdapter().uninstall(item(id), tmpRoot, 'global', {});
  /** The generated file's frontmatter and body. */
  const readGenerated = (id) => {
    const match = readFileSync(agentFile(id), 'utf8').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    assert.ok(match, `no frontmatter in ${agentFile(id)}`);
    return { fields: yamlLib.load(match[1]), body: match[2] };
  };

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-pi-agents-')));
    src = resolve(tmpRoot, 'src');
    // Outside the home directory, so a resolver that ignored the variable
    // would write somewhere else.
    agentDir = resolve(tmpRoot, 'pi-agent');
    mkdirSync(resolve(src, 'agents'), { recursive: true });
    mkdirSync(resolve(tmpRoot, 'home'), { recursive: true });
    writeFileSync(resolve(src, 'package.json'), JSON.stringify({ name: 'agent-almanac', version: '9.9.9-test' }));
    const agent = (tools, extra = '') => `---\nname: x\ndescription: An agent for the test.\ntools: [${tools}]\nmodel: sonnet\n${extra}---\n\n# Agent\n\nThe body line.\n`;
    writeFileSync(resolve(src, 'agents/full-agent.md'), agent('Read, Write, Edit, Bash, Grep, Glob, WebFetch'));
    writeFileSync(resolve(src, 'agents/readonly-agent.md'), agent('Read, Grep, Glob'));
    writeFileSync(resolve(src, 'agents/web-agent.md'), agent('WebFetch, WebSearch'));
    // A description that needs YAML quoting: a leading `@`, `: `, ` #`, both quote kinds, a newline.
    writeFileSync(resolve(src, 'agents/quoted-agent.md'), '---\nname: x\ndescription: "@review: uses # and \\"double\\" and \'single\' quotes\\nsecond line"\ntools: [Read]\n---\n\nThe body line.\n');
    for (const key of ['HOME', 'USERPROFILE', 'PI_CODING_AGENT_DIR']) saved[key] = process.env[key];
    process.env.HOME = resolve(tmpRoot, 'home');
    process.env.USERPROFILE = resolve(tmpRoot, 'home');
    process.env.PI_CODING_AGENT_DIR = agentDir;
  });

  after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmTree(tmpRoot);
  });

  it('maps Claude Code tool names to pi built-ins, dropping and naming the rest', () => {
    assert.deepEqual(piAdapterModule.mapAgentTools(['Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Read']), {
      mapped: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      dropped: ['WebFetch', 'WebSearch'],
    });
    assert.deepEqual(piAdapterModule.mapAgentTools('Read, Glob'), { mapped: ['read', 'find'], dropped: [] });
    // A name the map inherits from Object.prototype is not a tool.
    assert.deepEqual(piAdapterModule.mapAgentTools(['constructor', 'toString', 'Read']), { mapped: ['read'], dropped: ['constructor', 'toString'] });
  });

  it('declares agents global-only', () => {
    assert.deepEqual(new PiAdapter().scopesFor('agent'), ['global']);
  });

  it('generates <agent-dir>/agents/<id>.md with mapped tools, no model, the body, and a sidecar marker', async () => {
    const result = await install('full-agent');
    assert.equal(result.action, 'created', JSON.stringify(result));
    assert.equal(result.path, agentFile('full-agent'));
    // The literal, not the imported constant, so a rewording of the note is seen.
    assert.ok(result.note.startsWith("pi reads it only through its example subagent extension, or a compatible one, installed per that extension's README"), result.note);
    assert.ok(result.note.endsWith('tools with no pi built-in were dropped: WebFetch'), result.note);
    const { fields, body } = readGenerated('full-agent');
    assert.deepEqual(fields, { name: 'full-agent', description: 'An agent for the test.', tools: 'read, write, edit, bash, grep, find' });
    assert.ok(body.includes('The body line.'), body);
    assert.equal(existsSync(sidecar('full-agent')), true);
    assert.equal(existsSync(resolve(tmpRoot, 'home', '.pi')), false, 'the install ignored $PI_CODING_AGENT_DIR');
  });

  it('quotes a description that needs it, so the generated frontmatter reads back as the source', async () => {
    // pi's discoverAgents parses this frontmatter; one unquoted description would make it throw (#1064 round 1, SF-2).
    const result = await install('quoted-agent');
    assert.equal(result.action, 'created', JSON.stringify(result));
    assert.equal(readGenerated('quoted-agent').fields.description, '@review: uses # and "double" and \'single\' quotes\nsecond line');
    rmSync(agentFile('quoted-agent'));
    rmSync(sidecar('quoted-agent'));
  });

  it('never widens an agent: a read-only agent stays read-only', async () => {
    await install('readonly-agent');
    assert.equal(readGenerated('readonly-agent').fields.tools, 'read, grep, find');
  });

  it('refuses an agent whose tools all lack a pi built-in, and writes nothing', async () => {
    const result = await install('web-agent');
    assert.equal(result.action, 'skipped');
    assert.match(result.note, /none of its tools has a pi built-in \(WebFetch, WebSearch\)/);
    assert.equal(existsSync(agentFile('web-agent')), false);
    // A dry run reports the refusal the real run makes, not "created" (#1064 round 1, NIT-4).
    assert.equal((await install('web-agent', { dryRun: true })).action, 'skipped');
  });

  it('refuses an agent that declares no tools, and writes nothing', async () => {
    // Without `tools:` the extension passes no --tools and pi uses its default set.
    writeFileSync(resolve(src, 'agents/notools-agent.md'), '---\nname: x\ndescription: No tools.\n---\n\nThe body line.\n');
    const result = await install('notools-agent');
    assert.equal(result.action, 'skipped');
    assert.equal(result.note, 'none of its tools has a pi built-in (it declares none); not installed');
    assert.equal(existsSync(agentFile('notools-agent')), false);
  });

  it('falls back to the registry item\'s tools when the source declares none', async () => {
    const result = await new PiAdapter().install({ ...item('notools-agent'), tools: ['Read', 'Glob'] }, tmpRoot, 'global', { almanacRoot: src });
    assert.equal(result.action, 'created', JSON.stringify(result));
    assert.equal(readGenerated('notools-agent').fields.tools, 'read, find');
    rmSync(agentFile('notools-agent'));
    rmSync(sidecar('notools-agent'));
  });

  it('generates the same file under --from-package copy', async () => {
    rmSync(agentFile('readonly-agent'));
    rmSync(sidecar('readonly-agent'));
    const result = await install('readonly-agent', { placement: 'copy', copyFrom: { name: 'agent-almanac', version: '9.9.9-test' } });
    assert.equal(result.action, 'created');
    assert.equal(readGenerated('readonly-agent').fields.tools, 'read, grep, find');
  });

  it('lists only the agents it generated', async () => {
    writeFileSync(agentFile('users-own'), '---\nname: users-own\ndescription: mine\n---\n');
    const listed = (await new PiAdapter().listInstalled(tmpRoot, 'global')).filter((entry) => entry.type === 'agent').map((entry) => entry.id).sort();
    assert.deepEqual(listed, ['full-agent', 'readonly-agent']);
    // Agents are global only, so a project-scope listing (and the audit built on it) sees them too.
    const atProject = (await new PiAdapter().listInstalled(tmpRoot, 'project')).filter((entry) => entry.type === 'agent').map((entry) => entry.id).sort();
    assert.deepEqual(atProject, ['full-agent', 'readonly-agent']);
  });

  it('uninstall removes an unedited generated agent and its sidecar', async () => {
    const result = await uninstall('readonly-agent');
    assert.equal(result.action, 'removed', JSON.stringify(result));
    assert.equal(existsSync(agentFile('readonly-agent')), false);
    assert.equal(existsSync(sidecar('readonly-agent')), false);
  });

  it('keeps a user\'s own same-named file on install, install --force and uninstall', async () => {
    const mine = '---\nname: full-agent-mine\n---\nmine\n';
    rmSync(agentFile('full-agent'));
    rmSync(sidecar('full-agent'));
    writeFileSync(agentFile('full-agent'), mine);
    for (const result of [await install('full-agent'), await install('full-agent', { force: true }), await uninstall('full-agent')]) {
      assert.equal(result.action, 'skipped', JSON.stringify(result));
    }
    assert.equal(readFileSync(agentFile('full-agent'), 'utf8'), mine);
    rmSync(agentFile('full-agent'));
  });

  it('keeps a generated agent the user edited, on install --force and uninstall', async () => {
    await install('full-agent');
    writeFileSync(agentFile('full-agent'), `${readFileSync(agentFile('full-agent'), 'utf8')}my own line\n`);
    for (const [result, purpose] of [[await install('full-agent', { force: true }), 'replace'], [await uninstall('full-agent'), 'remove']]) {
      assert.equal(result.action, 'skipped', JSON.stringify(result));
      assert.equal(result.reason, 'edited');
      assert.equal(result.note, `edited since it was copied (modified: full-agent.md); kept, delete it by hand to ${purpose} it`);
    }
    assert.match(readFileSync(agentFile('full-agent'), 'utf8'), /my own line\n$/);
    rmSync(agentFile('full-agent'));
    rmSync(sidecar('full-agent'));
  });

  it('never removes or replaces a link at the path, even with --force', async () => {
    const target = resolve(tmpRoot, 'linked-agent.md');
    writeFileSync(target, '---\nname: full-agent\n---\nlinked\n');
    symlinkSync(target, agentFile('full-agent'));
    for (const result of [await install('full-agent', { force: true }), await uninstall('full-agent')]) {
      assert.equal(result.action, 'skipped', JSON.stringify(result));
      assert.equal(result.reason, 'foreign');
    }
    assert.equal(lstatSync(agentFile('full-agent')).isSymbolicLink(), true);
    assert.equal(readlinkSync(agentFile('full-agent')), target);
  });

  it('install without --force keeps what is there and says what it is', async () => {
    const kept = (result) => ({ action: result.action, reason: result.reason, note: result.note });
    // The link the test above left at the path.
    assert.deepEqual(kept(await install('full-agent')), {
      action: 'skipped', reason: 'foreign',
      note: "a link is here, which agent-almanac never removes or replaces in pi's agents folder; not installed by agent-almanac; left in place",
    });
    rmSync(agentFile('full-agent'));
    writeFileSync(agentFile('full-agent'), '---\nname: mine\n---\nmine\n');
    assert.deepEqual(kept(await install('full-agent')), { action: 'skipped', reason: 'foreign', note: 'not installed by agent-almanac; left in place' });
    rmSync(agentFile('full-agent'));
    assert.equal((await install('full-agent')).action, 'created');
    // Outside copy placement the note says to re-run the same install with `--force`;
    // `--from-package copy` is refused from a clone (#1064 round 1, SF-3), and plain
    // `install --force` from an npm package root (round 2, R2-SF-1).
    const regenerate = 'run the same install with `--force` to regenerate it from the current source if it is unedited';
    assert.deepEqual(kept(await install('full-agent')), { action: 'skipped', reason: 'already-copied', note: `already generated from agent-almanac 9.9.9-test; ${regenerate}` });
    rmSync(agentFile('full-agent'));
    rmSync(sidecar('full-agent'));
    // Generated by an older package version, then installed again from this one.
    assert.equal((await install('full-agent', { copyFrom: { name: 'agent-almanac', version: '1.0.0' } })).action, 'created');
    assert.deepEqual(kept(await install('full-agent')), { action: 'skipped', reason: 'other-version', note: `already generated from agent-almanac 1.0.0; ${regenerate}` });
    // In copy placement the package's own note stays: there `--from-package copy` is the command.
    assert.match((await install('full-agent', { placement: 'copy', copyFrom: { name: 'agent-almanac', version: '9.9.9-test' } })).note, /^already a copy of agent-almanac 1\.0\.0; `install --force --from-package copy` replaces it/);
  });

  it('install --force replaces an unedited generated agent with the current source', async () => {
    // Its own precondition, not the state the test above left: on an empty path a
    // "created" would show nothing about replacing (#1064 round 1, NIT-2).
    for (const path of [agentFile('full-agent'), sidecar('full-agent')]) rmSync(path, { force: true });
    assert.equal((await install('full-agent')).action, 'created');
    assert.equal(readGenerated('full-agent').fields.description, 'An agent for the test.');
    // A changed source description shows the file was rewritten.
    const sourcePath = resolve(src, 'agents/full-agent.md');
    const original = readFileSync(sourcePath, 'utf8');
    writeFileSync(sourcePath, original.replace('description: An agent for the test.', 'description: The agent, updated.'));
    try {
      const result = await install('full-agent', { force: true });
      assert.equal(result.action, 'created', JSON.stringify(result));
      assert.equal(readGenerated('full-agent').fields.description, 'The agent, updated.');
      assert.equal(existsSync(sidecar('full-agent')), true);
    } finally {
      writeFileSync(sourcePath, original);
    }
  });
});

// ── Antigravity CLI adapter (#1129) ──────────────────────────────
//
// Skills: `<project>/.agents/skills/<id>/` (project) and
// `~/.gemini/config/skills/<id>/` (global).
// Agents: `~/.gemini/config/agents/<id>.md` (global only, generated): Claude
// tool names map to Antigravity built-ins as a YAML array (`[]string`), Claude
// model tiers (`haiku`/`sonnet`/`opus`) are omitted while valid Antigravity
// tiers (`inherit`/`flash_lite`/`flash`/`pro`) are preserved, and ownership is
// tracked via placement.js's sidecar marker without ever touching links.
describe('Antigravity CLI adapter (#1129)', () => {
  const cliEntry = resolve(ROOT, 'cli/index.js');
  let tmpRoot;
  let src;
  let fakeHome;
  let proj;
  const saved = {};
  const agentsBase = () => resolve(fakeHome, '.gemini/config/agents');
  const agentFile = (id) => resolve(agentsBase(), `${id}.md`);
  const sidecar = (id) => resolve(agentsBase(), `.${id}.md.agent-almanac-copy.json`);
  const item = (id) => ({ type: 'agent', id, sourcePath: resolve(src, 'agents', `${id}.md`) });
  const install = (id, extra = {}) => new AntigravityAdapter().install(item(id), proj, 'global', { almanacRoot: src, ...extra });
  const uninstall = (id) => new AntigravityAdapter().uninstall(item(id), proj, 'global', {});
  const readGenerated = (id) => {
    const match = readFileSync(agentFile(id), 'utf8').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    assert.ok(match, `no frontmatter in ${agentFile(id)}`);
    return { fields: yamlLib.load(match[1]), body: match[2] };
  };
  const spawnCli = (args, cwd, envOverrides = {}) => {
    const res = spawnSync(process.execPath, [cliEntry, ...args, '--source', ROOT], {
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...sandboxEnv(fakeHome), ...envOverrides },
    });
    assert.equal(res.error, undefined, `CLI spawn error: ${res.error}\n${res.stderr ?? ''}`);
    assert.equal(res.signal, null, `CLI killed by ${res.signal}\n${res.stderr ?? ''}`);
    return res;
  };

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-antigravity-')));
    src = resolve(tmpRoot, 'src');
    fakeHome = resolve(tmpRoot, 'home');
    proj = resolve(tmpRoot, 'proj');
    mkdirSync(resolve(src, 'agents'), { recursive: true });
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(proj, { recursive: true });
    writeFileSync(resolve(src, 'package.json'), JSON.stringify({ name: 'agent-almanac', version: '9.9.9-test' }));
    const agent = (tools, modelLine = 'model: sonnet\n') => `---\nname: x\ndescription: An agent for the test.\ntools: [${tools}]\n${modelLine}---\n\n# Agent\n\nThe body line.\n`;
    writeFileSync(resolve(src, 'agents/full-agent.md'), agent('Read, Write, Edit, Bash, Grep, Glob, WebFetch, WebSearch'));
    writeFileSync(resolve(src, 'agents/readonly-agent.md'), agent('Read, Grep, Glob', 'model: opus\n'));
    writeFileSync(resolve(src, 'agents/pro-agent.md'), agent('Read, Bash', 'model: pro\n'));
    writeFileSync(resolve(src, 'agents/web-only-agent.md'), agent('Grep, Glob, WebFetch'));
    writeFileSync(resolve(src, 'agents/quoted-agent.md'), '---\nname: x\ndescription: "@review: uses # and \\"double\\" and \'single\' quotes\\nsecond line"\ntools: [Read]\nmodel: haiku\n---\n\nThe body line.\n');
    for (const key of SANDBOX_KEYS) saved[key] = process.env[key];
    Object.assign(process.env, sandboxEnv(fakeHome));
    for (const key of SANDBOX_KEYS) {
      if (!(key in sandboxEnv(fakeHome))) delete process.env[key];
    }
  });

  after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmTree(tmpRoot);
  });

  it('is registered in adapters/index.js and declares skill/agent scopes', () => {
    assert.ok(listAdapterIds().includes('antigravity'));
    const adapter = getAdapter('antigravity');
    assert.ok(adapter instanceof AntigravityAdapter);
    assert.deepEqual(adapter.scopesFor('skill'), ['project', 'global']);
    assert.deepEqual(adapter.scopesFor('agent'), ['global']);
  });

  it('detect() checks ~/.gemini/antigravity-cli or <project>/.agent, and detectFrameworks() omits it to avoid colliding with universal', async () => {
    const adapter = new AntigravityAdapter();
    const emptyProj = resolve(tmpRoot, 'detect-empty');
    const dotAgentProj = resolve(tmpRoot, 'detect-dotagent');
    mkdirSync(emptyProj, { recursive: true });
    mkdirSync(resolve(dotAgentProj, '.agent'), { recursive: true });
    assert.equal(await adapter.detect(emptyProj), false);
    assert.equal(await adapter.detect(dotAgentProj), true);
    assert.equal(detectFrameworks(dotAgentProj).some((d) => d.id === 'antigravity'), false);
    mkdirSync(resolve(fakeHome, '.gemini/antigravity-cli'), { recursive: true });
    try {
      assert.equal(await adapter.detect(emptyProj), true);
      assert.equal(detectFrameworks(emptyProj).some((d) => d.id === 'antigravity'), false);
    } finally {
      rmTree(resolve(fakeHome, '.gemini/antigravity-cli'));
    }
  });

  it('maps Claude tool names to Antigravity built-ins and validates model tiers', () => {
    assert.deepEqual(antigravityAdapterModule.mapAgentTools(['Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Read']), {
      mapped: ['read_file', 'write_file', 'edit_file', 'run_command', 'search_web'],
      dropped: ['Grep', 'Glob', 'WebFetch'],
    });
    assert.deepEqual(antigravityAdapterModule.mapAgentTools('Read, WebSearch'), { mapped: ['read_file', 'search_web'], dropped: [] });
    assert.deepEqual(antigravityAdapterModule.mapAgentTools(['constructor', 'toString', 'Read']), { mapped: ['read_file'], dropped: ['constructor', 'toString'] });
    assert.deepEqual(antigravityAdapterModule.mapAgentTools([null, undefined, '', 'Read']), { mapped: ['read_file'], dropped: [] });
    for (const tier of ['inherit', 'flash_lite', 'flash', 'pro']) {
      assert.deepEqual(antigravityAdapterModule.mapAgentModel(tier), { mapped: tier, dropped: null });
    }
    for (const tier of ['haiku', 'sonnet', 'opus']) {
      assert.deepEqual(antigravityAdapterModule.mapAgentModel(tier), { mapped: null, dropped: tier });
    }
    assert.deepEqual(antigravityAdapterModule.mapAgentModel(undefined), { mapped: null, dropped: null });
  });

  it('generates ~/.gemini/config/agents/<id>.md with YAML-list tools, Claude model omitted, body, and sidecar marker', async () => {
    const result = await install('full-agent');
    assert.equal(result.action, 'created', JSON.stringify(result));
    assert.equal(result.path, agentFile('full-agent'));
    assert.equal(result.details, 'generated');
    assert.match(result.note, /model "sonnet" omitted \(inherits session model\)/);
    assert.match(result.note, /tools with no Antigravity built-in were dropped: Grep, Glob, WebFetch/);
    const { fields, body } = readGenerated('full-agent');
    assert.equal(Array.isArray(fields.tools), true, 'agy requires tools: to be a YAML sequence, not a string');
    assert.deepEqual(fields, {
      name: 'full-agent',
      description: 'An agent for the test.',
      tools: ['read_file', 'write_file', 'edit_file', 'run_command', 'search_web'],
    });
    assert.equal('model' in fields, false);
    assert.ok(body.includes('The body line.'), body);
    assert.equal(existsSync(sidecar('full-agent')), true);
  });

  it('preserves valid Antigravity model tiers when present in source', async () => {
    const result = await install('pro-agent');
    assert.equal(result.action, 'created', JSON.stringify(result));
    assert.equal(result.note, undefined);
    const { fields } = readGenerated('pro-agent');
    assert.deepEqual(fields, {
      name: 'pro-agent',
      description: 'An agent for the test.',
      tools: ['read_file', 'run_command'],
      model: 'pro',
    });
    rmSync(agentFile('pro-agent'));
    rmSync(sidecar('pro-agent'));
  });

  it('quotes special-character descriptions cleanly and keeps read-only agents read-only', async () => {
    assert.equal((await install('quoted-agent')).action, 'created');
    assert.equal(readGenerated('quoted-agent').fields.description, '@review: uses # and "double" and \'single\' quotes\nsecond line');
    rmSync(agentFile('quoted-agent'));
    rmSync(sidecar('quoted-agent'));

    assert.equal((await install('readonly-agent')).action, 'created');
    assert.deepEqual(readGenerated('readonly-agent').fields.tools, ['read_file']);
    assert.equal('model' in readGenerated('readonly-agent').fields, false);
  });

  it('refuses agents with no Antigravity built-in tools (including dryRun) and falls back to item.tools', async () => {
    const webRes = await install('web-only-agent');
    assert.equal(webRes.action, 'skipped');
    assert.match(webRes.note, /none of its tools has an Antigravity built-in \(Grep, Glob, WebFetch\)/);
    assert.equal(existsSync(agentFile('web-only-agent')), false);
    assert.equal((await install('web-only-agent', { dryRun: true })).action, 'skipped');

    writeFileSync(resolve(src, 'agents/notools-agent.md'), '---\nname: x\ndescription: No tools.\n---\n\nBody.\n');
    const noneRes = await install('notools-agent');
    assert.equal(noneRes.action, 'skipped');
    assert.equal(noneRes.note, 'none of its tools has an Antigravity built-in (it declares none); not installed');

    const fallbackRes = await new AntigravityAdapter().install({ ...item('notools-agent'), tools: ['Read', 'WebSearch'] }, proj, 'global', { almanacRoot: src });
    assert.equal(fallbackRes.action, 'created', JSON.stringify(fallbackRes));
    assert.deepEqual(readGenerated('notools-agent').fields.tools, ['read_file', 'search_web']);
    rmSync(agentFile('notools-agent'));
    rmSync(sidecar('notools-agent'));
  });

  it('lists only generated agents (at both scopes), uninstalls unedited ones, and protects user files, edits, and symlinks', async () => {
    // Seed preconditions explicitly so this test passes when run in isolation (#1129 round 1, S1).
    for (const id of ['full-agent', 'readonly-agent', 'users-own']) {
      rmSync(agentFile(id), { force: true });
      rmSync(sidecar(id), { force: true });
    }
    assert.equal((await install('full-agent')).action, 'created');
    assert.equal((await install('readonly-agent')).action, 'created');
    writeFileSync(agentFile('users-own'), '---\nname: users-own\ndescription: mine\n---\n');
    const atGlobal = (await new AntigravityAdapter().listInstalled(proj, 'global')).filter((e) => e.type === 'agent').map((e) => e.id).sort();
    const atProject = (await new AntigravityAdapter().listInstalled(proj, 'project')).filter((e) => e.type === 'agent').map((e) => e.id).sort();
    assert.deepEqual(atGlobal, ['full-agent', 'readonly-agent']);
    assert.deepEqual(atProject, ['full-agent', 'readonly-agent']);

    // Uninstall removes unedited generated agent + sidecar
    const removed = await uninstall('readonly-agent');
    assert.equal(removed.action, 'removed', JSON.stringify(removed));
    assert.equal(existsSync(agentFile('readonly-agent')), false);
    assert.equal(existsSync(sidecar('readonly-agent')), false);

    // Regenerate note outside copy mode for both already-copied and other-version (#1129 round 1, S2)
    const regenerate = 'run the same install with `--force` to regenerate it from the current source if it is unedited';
    const alreadyRes = await install('full-agent');
    assert.equal(alreadyRes.action, 'skipped');
    assert.equal(alreadyRes.reason, 'already-copied');
    assert.equal(alreadyRes.note, `already generated from agent-almanac 9.9.9-test; ${regenerate}`);

    rmSync(agentFile('full-agent'));
    rmSync(sidecar('full-agent'));
    assert.equal((await install('full-agent', { copyFrom: { name: 'agent-almanac', version: '1.0.0' } })).action, 'created');
    const otherVerRes = await install('full-agent');
    assert.equal(otherVerRes.action, 'skipped');
    assert.equal(otherVerRes.reason, 'other-version');
    assert.equal(otherVerRes.note, `already generated from agent-almanac 1.0.0; ${regenerate}`);

    // Edited generated agent is kept on --force and uninstall
    writeFileSync(agentFile('full-agent'), `${readFileSync(agentFile('full-agent'), 'utf8')}custom line\n`);
    assert.equal((await install('full-agent', { force: true })).reason, 'edited');
    assert.equal((await uninstall('full-agent')).reason, 'edited');
    rmSync(agentFile('full-agent'));
    rmSync(sidecar('full-agent'));

    // dryRun on a normal installable agent reports dry-run and writes nothing (#1129 round 1, S3)
    const dryRes = await install('full-agent', { dryRun: true });
    assert.equal(dryRes.action, 'created');
    assert.equal(dryRes.details, 'dry-run');
    assert.equal(existsSync(agentFile('full-agent')), false);

    // User's own file is kept on install, install --force, and uninstall
    writeFileSync(agentFile('full-agent'), '---\nname: mine\n---\nmine\n');
    for (const r of [await install('full-agent'), await install('full-agent', { force: true }), await uninstall('full-agent')]) {
      assert.equal(r.action, 'skipped', JSON.stringify(r));
      assert.equal(r.reason, 'foreign');
    }
    rmSync(agentFile('full-agent'));

    // Symlink at path is never touched — including dryRun and --force (#1129 round 1, S3)
    const target = resolve(tmpRoot, 'linked-agent.md');
    writeFileSync(target, '---\nname: full-agent\n---\nlinked\n');
    symlinkSync(target, agentFile('full-agent'));
    for (const r of [await install('full-agent', { dryRun: true }), await install('full-agent', { force: true }), await uninstall('full-agent')]) {
      assert.equal(r.action, 'skipped', JSON.stringify(r));
      assert.equal(r.reason, 'foreign');
      assert.match(r.note, /Antigravity's agents folder/);
    }
    assert.equal(lstatSync(agentFile('full-agent')).isSymbolicLink(), true);
    rmSync(agentFile('full-agent'));
    rmSync(agentFile('users-own'));
  });

  it('installs, audits, and uninstalls skills and agents end-to-end via CLI under sandboxEnv (#607, #1071)', () => {
    // Global skill install + audit + uninstall
    const skIn = spawnCli(['install', 'commit-changes', '-f', 'antigravity', '-g'], proj);
    assert.equal(skIn.status, 0, skIn.stderr || skIn.stdout);
    const globalSkillPath = resolve(fakeHome, '.gemini/config/skills/commit-changes');
    assert.equal(lstatSync(globalSkillPath).isSymbolicLink(), true);
    assert.equal(isAbsolute(readlinkSync(globalSkillPath)), true);

    const skAudit = spawnCli(['audit', '-f', 'antigravity', '-g'], proj);
    assert.equal(skAudit.status, 0, skAudit.stderr || skAudit.stdout);
    assert.match(skAudit.stdout, /1 skills installed/);

    const skOut = spawnCli(['uninstall', 'commit-changes', '-f', 'antigravity', '-g'], proj);
    assert.equal(skOut.status, 0, skOut.stderr || skOut.stdout);
    assert.equal(existsSync(globalSkillPath), false);

    // Agent install with explicit --scope project warns global-only (#607) and writes inside sandbox home (#1071)
    const agIn = spawnCli(['install', '--agent', 'code-reviewer', '--scope', 'project', '-f', 'antigravity'], proj);
    assert.equal(agIn.status, 0, agIn.stderr || agIn.stdout);
    assert.match(agIn.stdout, /Antigravity CLI is global-only; --scope project ignored \(installing to global\)\./);
    assert.equal(existsSync(agentFile('code-reviewer')), true);
    const { fields } = readGenerated('code-reviewer');
    assert.equal(Array.isArray(fields.tools), true);
    assert.equal('model' in fields, false);

    const agAudit = spawnCli(['audit', '-f', 'antigravity'], proj);
    assert.equal(agAudit.status, 0, agAudit.stderr || agAudit.stdout);
    assert.match(agAudit.stdout, /1 agents installed/);

    const agOut = spawnCli(['uninstall', 'code-reviewer', '-f', 'antigravity'], proj);
    assert.equal(agOut.status, 0, agOut.stderr || agOut.stdout);
    assert.equal(existsSync(agentFile('code-reviewer')), false);
    assert.equal(existsSync(sidecar('code-reviewer')), false);

    // Split-adapter #607 warning when both skill and agent are in play at --scope project (#1129 round 1, S3)
    const splitAudit = spawnCli(['audit', '--scope', 'project', '-f', 'antigravity'], proj);
    assert.equal(splitAudit.status, 0, splitAudit.stderr || splitAudit.stdout);
    assert.match(splitAudit.stdout, /Antigravity CLI: agents are global-only; --scope project ignored for agents\./);
  });

  it('install --force regenerates an unedited agent, skips unsupported team items, and surfaces unreadable sidecars through auditAll', async () => {
    for (const p of [agentFile('full-agent'), sidecar('full-agent')]) rmSync(p, { force: true });
    assert.equal((await install('full-agent')).action, 'created');
    assert.equal(readGenerated('full-agent').fields.description, 'An agent for the test.');
    const sourcePath = resolve(src, 'agents/full-agent.md');
    const original = readFileSync(sourcePath, 'utf8');
    writeFileSync(sourcePath, original.replace('description: An agent for the test.', 'description: Updated agent.'));
    try {
      const regen = await install('full-agent', { force: true });
      assert.equal(regen.action, 'created', JSON.stringify(regen));
      assert.equal(readGenerated('full-agent').fields.description, 'Updated agent.');
    } finally {
      writeFileSync(sourcePath, original);
    }

    // Copy-mode note stays package-specific
    const copyRes = await install('full-agent', { placement: 'copy', copyFrom: { name: 'agent-almanac', version: '1.0.0' } });
    assert.equal(copyRes.action, 'skipped');
    assert.match(copyRes.note, /`install --force --from-package copy` replaces it/);

    // Team items are skipped on install and uninstall
    const adapter = new AntigravityAdapter();
    assert.equal((await adapter.install({ type: 'team', id: 'dyad' }, proj, 'project', { almanacRoot: src })).action, 'skipped');
    assert.equal((await adapter.uninstall({ type: 'team', id: 'dyad' }, proj, 'project', {})).action, 'skipped');

    // Unreadable sidecar is surfaced in listInstalled and reported by auditAll() without counting as installed (#1129 round 1, S3)
    writeFileSync(sidecar('full-agent'), '{not valid json');
    const [audited] = await auditAll([adapter], proj, 'global', { almanacRoot: src });
    assert.equal(audited.ok.some((l) => /agents installed/.test(l)), false);
    assert.equal(audited.warnings.some((w) => /copy marker agent-almanac cannot read/.test(w) && w.includes('full-agent')), true, JSON.stringify(audited.warnings));
    rmSync(agentFile('full-agent'));
    rmSync(sidecar('full-agent'));
  });
});

// ── generated files: the CLI removes or replaces only its own (#998) ──
//
// windsurf's rules, ai-edge's distillations and vibe's agent TOML are files the
// CLI generates. Before #998 their uninstall unlinked whatever regular file sat
// at the path, and install --force overwrote it. Now each is written through
// placeGenerated(), with the sidecar marker a copy carries, and removed through
// removeGenerated(): a marked, unedited file goes; an unmarked file holding
// exactly what this version would generate (agent-almanac 1.9.1 and earlier
// wrote no marker) is taken over; anything else is kept with a note.
//
// Each test builds its own sandbox, so a mutant that breaks one test cannot
// fail a later one through the state it leaves.

describe('generated files: the CLI removes or replaces only its own (#998)', () => {
  const cliEntry = resolve(ROOT, 'cli/index.js');
  // The literals, not the imported constants, so a rewording is seen.
  const UNMARKED = 'no agent-almanac marker, and not what this version would generate there: written by hand, or by agent-almanac 1.9.1 or earlier; left in place';
  const UNCOMPARED = 'no agent-almanac marker, and its source could not be read to compare; left in place';
  const ADOPTED = "an unmarked file holding exactly this content was here (as agent-almanac 1.9.1 and earlier wrote it, with no marker); it was replaced by an identical file carrying agent-almanac's marker";
  const UNMARKED_REMOVED = 'unmarked, and exactly what this version generates (as agent-almanac 1.9.1 and earlier wrote it, with no marker); removed';
  const MY_OWN = 'MY OWN file, never written by agent-almanac\n';

  const SITES = [
    { name: 'windsurf rule', adapter: () => getAdapter('windsurf'), item: (sb) => sb.skill, scope: 'project', path: (sb) => resolve(sb.proj, '.windsurf/rules/gen-skill.md') },
    { name: 'ai-edge skill', adapter: () => getAdapter('ai-edge'), item: (sb) => sb.skill, scope: 'project', path: (sb) => resolve(sb.proj, '.ai-edge/skills/gen-skill.md') },
    { name: 'ai-edge agent', adapter: () => getAdapter('ai-edge'), item: (sb) => sb.agent, scope: 'project', path: (sb) => resolve(sb.proj, '.ai-edge/agents/gen-agent.md') },
    { name: 'vibe agent', adapter: () => getAdapter('vibe'), item: (sb) => sb.agent, scope: 'global', path: (sb) => resolve(sb.home, '.vibe/agents/gen-agent.toml') },
  ];

  /** A fresh content root, project and home for one test; HOME points at the home (vibe's agents live there). */
  async function inSandbox(label, fn) {
    const root = realpathSync(mkdtempSync(resolve(tmpdir(), `almanac-998-${label}-`)));
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    try {
      const src = resolve(root, 'src');
      const proj = resolve(root, 'proj');
      const home = resolve(root, 'home');
      mkdirSync(resolve(src, 'skills/gen-skill'), { recursive: true });
      mkdirSync(resolve(src, 'agents'), { recursive: true });
      mkdirSync(proj, { recursive: true });
      mkdirSync(home, { recursive: true });
      writeFileSync(resolve(src, 'package.json'), JSON.stringify({ name: 'agent-almanac', version: '9.9.9-test' }));
      copyFileSync(resolve(ROOT, 'skills/commit-changes/SKILL.md'), resolve(src, 'skills/gen-skill/SKILL.md'));
      copyFileSync(resolve(ROOT, 'agents/code-reviewer.md'), resolve(src, 'agents/gen-agent.md'));
      process.env.HOME = home;
      process.env.USERPROFILE = home;
      await fn({
        root, src, proj, home,
        skill: { type: 'skill', id: 'gen-skill', sourceDir: resolve(src, 'skills/gen-skill'), sourcePath: resolve(src, 'skills/gen-skill/SKILL.md') },
        agent: { type: 'agent', id: 'gen-agent', sourcePath: resolve(src, 'agents/gen-agent.md'), description: 'An agent for the test.', tools: ['Read', 'Grep'] },
      });
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmTree(root);
    }
  }

  const install = (site, sb, extra = {}) => site.adapter().install(site.item(sb), sb.proj, site.scope, { almanacRoot: sb.src, ...extra });
  // No almanacRoot: the CLI's uninstall passes none (cli/index.js).
  const uninstall = (site, sb, extra = {}) => site.adapter().uninstall(site.item(sb), sb.proj, site.scope, { ...extra });
  const plant = (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };

  for (const site of SITES) {
    it(`${site.name}: keeps a user's own file on uninstall, install and install --force, and names it as kept`, async () => {
      await inSandbox('own', async (sb) => {
        const path = site.path(sb);
        plant(path, MY_OWN);
        const kept = { action: 'skipped', path, reason: 'foreign', note: UNMARKED };
        assert.deepEqual(await uninstall(site, sb), kept);
        assert.deepEqual(await install(site, sb), kept);
        assert.deepEqual(await install(site, sb, { force: true }), kept);
        assert.equal(readFileSync(path, 'utf8'), MY_OWN);
        assert.equal(existsSync(placement.sidecarPath(path)), false);
      });
    });

    it(`${site.name}: installs a marked file, and uninstall removes it and its sidecar`, async () => {
      await inSandbox('marked', async (sb) => {
        const path = site.path(sb);
        assert.deepEqual(await install(site, sb), { action: 'created', path, details: 'generated' });
        assert.equal(existsSync(placement.sidecarPath(path)), true);
        assert.deepEqual(await uninstall(site, sb), { action: 'removed', path, details: 'generated' });
        assert.equal(existsSync(path), false);
        assert.equal(existsSync(placement.sidecarPath(path)), false);
      });
    });

    it(`${site.name}: a second install keeps the file and names the same install with --force`, async () => {
      await inSandbox('again', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        assert.deepEqual(await install(site, sb), {
          action: 'skipped', path, reason: 'already-copied',
          note: 'already generated from agent-almanac 9.9.9-test; run the same install with `--force` to regenerate it from the current source if it is unedited',
        });
      });
    });

    it(`${site.name}: keeps a generated file the user edited, on install --force and uninstall`, async () => {
      await inSandbox('edited', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        writeFileSync(path, `${readFileSync(path, 'utf8')}an edit\n`);
        const forced = await install(site, sb, { force: true });
        assert.equal(forced.reason, 'edited', JSON.stringify(forced));
        assert.ok(forced.note.startsWith('edited since it was generated'), forced.note);
        const removed = await uninstall(site, sb);
        assert.equal(removed.reason, 'edited', JSON.stringify(removed));
        assert.ok(removed.note.startsWith('edited since it was generated'), removed.note);
        assert.ok(readFileSync(path, 'utf8').endsWith('an edit\n'));
      });
    });

    it(`${site.name}: a plain install takes over an unmarked file holding exactly this version's output, and marks it`, async () => {
      await inSandbox('adopt', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        const bytes = readFileSync(path);
        rmSync(placement.sidecarPath(path)); // as agent-almanac 1.9.1 left it
        assert.deepEqual(await install(site, sb), { action: 'created', path, details: 'generated', note: ADOPTED });
        assert.equal(existsSync(placement.sidecarPath(path)), true);
        assert.ok(readFileSync(path).equals(bytes), 'taking the file over changed its content');
      });
    });

    it(`${site.name}: a takeover keeps the file's permission bits`, { skip: process.platform === 'win32' && 'POSIX permission bits' }, async () => {
      await inSandbox('mode', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        rmSync(placement.sidecarPath(path));
        chmodSync(path, 0o444);
        try {
          assert.equal((await install(site, sb)).note, ADOPTED);
          assert.equal(lstatSync(path).mode & 0o777, 0o444);
        } finally {
          chmodSync(path, 0o644);
        }
      });
    });

    it(`${site.name}: uninstall removes an unmarked file holding exactly this version's output`, async () => {
      await inSandbox('legacy', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        rmSync(placement.sidecarPath(path));
        assert.deepEqual(await uninstall(site, sb), { action: 'removed', path, details: 'unmarked', note: UNMARKED_REMOVED });
        assert.equal(existsSync(path), false);
      });
    });

    it(`${site.name}: keeps an unmarked file one byte away from this version's output`, async () => {
      await inSandbox('near', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        rmSync(placement.sidecarPath(path));
        writeFileSync(path, `${readFileSync(path, 'utf8')}x`);
        const kept = { action: 'skipped', path, reason: 'foreign', note: UNMARKED };
        assert.deepEqual(await uninstall(site, sb), kept);
        assert.deepEqual(await install(site, sb, { force: true }), kept);
        assert.ok(readFileSync(path, 'utf8').endsWith('x'));
      });
    });

    it(`${site.name}: keeps an unmarked file the size of this version's output with one byte changed`, async () => {
      await inSandbox('same-size', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        rmSync(placement.sidecarPath(path));
        // A file of another size is refused by the size check before its bytes
        // are read, so only a file of the same size reaches the comparison of
        // bytes. The appended byte in the case above never does.
        const generated = readFileSync(path);
        const changed = Buffer.from(generated);
        changed[0] = changed[0] === 0x58 ? 0x59 : 0x58;
        writeFileSync(path, changed);
        assert.equal(lstatSync(path).size, generated.length);
        const kept = { action: 'skipped', path, reason: 'foreign', note: UNMARKED };
        assert.deepEqual(await uninstall(site, sb), kept);
        assert.deepEqual(await install(site, sb), kept);
        assert.deepEqual(await install(site, sb, { force: true }), kept);
        assert.ok(readFileSync(path).equals(changed));
      });
    });

    it(`${site.name}: replaces a link only with --force, never writes through it, and uninstall removes a dangling one`, async () => {
      await inSandbox('link', async (sb) => {
        const path = site.path(sb);
        const target = resolve(sb.root, 'target.txt');
        writeFileSync(target, 'TARGET\n');
        mkdirSync(dirname(path), { recursive: true });
        symlinkSync(target, path);
        assert.deepEqual(await install(site, sb), {
          action: 'skipped', path, reason: 'link-kept',
          note: `a link is here (-> ${target}); run the same install with \`--force\` to replace it with the generated file`,
        });
        assert.equal((await install(site, sb, { force: true })).action, 'created');
        assert.equal(lstatSync(path).isSymbolicLink(), false);
        assert.equal(readFileSync(target, 'utf8'), 'TARGET\n');
        await uninstall(site, sb);
        symlinkSync(resolve(sb.root, 'gone.txt'), path);
        assert.deepEqual(await uninstall(site, sb), { action: 'removed', path });
        assert.throws(() => lstatSync(path), { code: 'ENOENT' });
      });
    });
  }

  for (const site of SITES) {
    it(`${site.name}: keeps an unmarked file of this version's size that it cannot read, names the error, and does not throw (#1067 round 1, SF-1)`, { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs POSIX permissions and a non-root user' }, async () => {
      await inSandbox('unreadable', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        rmSync(placement.sidecarPath(path));
        chmodSync(path, 0o000); // same size as this version's output, so the comparison has to read it
        try {
          const kept = { action: 'skipped', path, reason: 'foreign', note: 'no agent-almanac marker, and it could not be read to compare (EACCES); left in place' };
          assert.deepEqual(await uninstall(site, sb), kept);
          assert.deepEqual(await install(site, sb), kept);
          assert.deepEqual(await install(site, sb, { force: true }), kept);
          assert.equal(existsSync(path), true);
        } finally {
          chmodSync(path, 0o644); // so the sandbox can be removed
        }
      });
    });
  }

  // vibe's TOML is built from the registry item and reads no file, so it has no such case.
  for (const site of SITES.filter((s) => s.name !== 'vibe agent')) {
    it(`${site.name}: keeps an unmarked file when the source cannot be read to compare, without throwing`, async () => {
      await inSandbox('nosource', async (sb) => {
        const path = site.path(sb);
        await install(site, sb);
        rmSync(placement.sidecarPath(path));
        const missing = { ...site.item(sb), sourceDir: resolve(sb.src, 'no-such-dir'), sourcePath: resolve(sb.src, 'no-such-dir/source.md') };
        assert.deepEqual(await site.adapter().uninstall(missing, sb.proj, site.scope, {}), { action: 'skipped', path, reason: 'foreign', note: UNCOMPARED });
        assert.equal(existsSync(path), true);
      });
    });
  }

  it('keeps an unmarked file holding exactly this version\'s output when a file that is not a marker sits at its marker\'s path', async () => {
    await inSandbox('clash', async (sb) => {
      const site = SITES[0];
      const path = site.path(sb);
      await install(site, sb);
      writeFileSync(placement.sidecarPath(path), 'not a marker\n');
      const kept = { action: 'skipped', path, reason: 'foreign', note: "beside it is a file at the marker's path that is not a marker this agent-almanac can read; left in place" };
      assert.deepEqual(await uninstall(site, sb), kept);
      assert.deepEqual(await install(site, sb, { force: true }), kept);
      assert.equal(readFileSync(placement.sidecarPath(path), 'utf8'), 'not a marker\n');
      assert.equal(existsSync(path), true);
    });
  });

  it('refuses to generate from a content root that names no package and version', async () => {
    await inSandbox('noident', async (sb) => {
      rmSync(resolve(sb.src, 'package.json'));
      await assert.rejects(install(SITES[0], sb), /^Error: not generated: .*package\.json names no package and version/);
      assert.equal(existsSync(SITES[0].path(sb)), false);
    });
  });

  it('never opens a FIFO at a generated path on uninstall', { skip: process.platform === 'win32' && 'POSIX FIFO' }, async () => {
    await inSandbox('fifo', async (sb) => {
      const path = SITES[0].path(sb);
      mkdirSync(dirname(path), { recursive: true });
      execSync(`mkfifo '${path}'`);
      // In a child with a timeout: reading a FIFO blocks, and a block in this
      // process would hang the whole suite instead of failing this test.
      // The regular-file check refuses a FIFO before the size check. Without
      // it (mutant P3), the size check would still refuse content of any
      // other size, since a FIFO's size is 0, so only empty content would
      // reach the read. That is not hypothetical: an empty SKILL.md condenses
      // to '' (condenseSkill).
      for (const content of ['x', '']) {
        const script = `
          import * as placement from ${JSON.stringify(resolve(ROOT, 'cli/lib/placement.js'))};
          const r = placement.removeGenerated(${JSON.stringify(dirname(path))}, 'gen-skill.md', { content: ${JSON.stringify(content)} });
          process.stdout.write(JSON.stringify(r));`;
        const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 10000 });
        assert.equal(res.error, undefined, `content ${JSON.stringify(content)}: the child blocked or failed to start: ${res.error}`);
        assert.equal(res.status, 0, res.stderr);
        assert.deepEqual(JSON.parse(res.stdout), { action: 'skipped', path, reason: 'foreign', note: UNMARKED });
      }
      assert.equal(lstatSync(path).isFIFO(), true);
    });
  });

  // End to end through the CLI, so the item uninstall builds is the one install
  // built: a vibe agent's TOML embeds its source path, and a difference there
  // would make the takeover of an unmarked file never fire.
  // uninstall takes bare names, resolved skill first, then agent: the same
  // registry item install --agent resolves.
  for (const [framework, installArgs, uninstallArgs, rel] of [
    ['windsurf', ['commit-changes'], ['commit-changes'], (sb) => resolve(sb.proj, '.windsurf/rules/commit-changes.md')],
    ['ai-edge', ['commit-changes'], ['commit-changes'], (sb) => resolve(sb.proj, '.ai-edge/skills/commit-changes.md')],
    ['vibe', ['--agent', 'code-reviewer'], ['code-reviewer'], (sb) => resolve(sb.home, '.vibe/agents/code-reviewer.toml')],
  ]) {
    it(`${framework}, through the CLI: uninstall removes an unmarked file the same install wrote, and keeps one a byte away`, async () => {
      await inSandbox(`cli-${framework}`, async (sb) => {
        const env = { ...process.env, HOME: sb.home, USERPROFILE: sb.home, HERMES_HOME: resolve(sb.home, '.hermes'), NO_COLOR: '1' };
        delete env.LOCALAPPDATA;
        delete env.PI_CODING_AGENT_DIR;
        const run = (verb) => {
          const args = verb === 'install' ? installArgs : uninstallArgs;
          const res = spawnSync(process.execPath, [cliEntry, verb, ...args, '-f', framework, '--source', ROOT], { cwd: sb.proj, env, encoding: 'utf8', timeout: 20000 });
          assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
          assert.equal(res.status, 0, `${verb}: ${res.stdout}${res.stderr}`);
          return res.stdout;
        };
        const path = rel(sb);
        run('install');
        rmSync(placement.sidecarPath(path));
        const bytes = readFileSync(path);
        assert.match(run('uninstall'), /1 removed/);
        assert.equal(existsSync(path), false);
        plant(path, Buffer.concat([bytes, Buffer.from('x')]));
        const out = run('uninstall');
        assert.match(out, /1 skipped/);
        assert.ok(out.includes(UNMARKED), out);
        assert.equal(existsSync(path), true);
      });
    });
  }
});

// ── audit exit codes, end to end (#439) ──────────────────────────
//
// The block above covers auditExitCode()'s logic, but it cannot see whether the
// command ever CALLS it: deleting `process.exitCode = auditExitCode(results)`
// from cli/index.js leaves every one of those assertions green, so #439 could
// regress verbatim under a refactor while CI stayed green. That is the same
// shape as the defect this whole change exists to close, so it is worth the
// three subprocesses. These tests spawn the real CLI and read its exit status.
//
// HOME is redirected at a fixture for the same reason the broken-symlink block
// does it: detectFrameworks() appends the global rules unconditionally
// (cli/lib/detector.js), so openclaw and hermes join the adapter list whenever
// the developer has ~/.openclaw or ~/.hermes. Since the exit code reduces over
// every adapter, one stale symlink in either would otherwise turn this repo's
// suite red on an untouched checkout — and block npm publish via prepublishOnly.
//
// Fixtures live in the OS temp dir rather than under ROOT, so a crashed run
// cannot leave state behind that poisons the next one.

describe('audit exit codes end to end (#439)', () => {
  const realSkill = resolve(ROOT, 'skills/commit-changes');
  const cliEntry = resolve(ROOT, 'cli/index.js');
  let tmpRoot;
  let savedHome;
  let savedUserProfile;
  let savedHermesHome;
  let savedLocalAppData;
  let savedPiAgentDir;

  /** A project fixture copilot detects, via .github/copilot-instructions.md. */
  function project(name) {
    const dir = resolve(tmpRoot, name);
    mkdirSync(resolve(dir, '.github'), { recursive: true });
    writeFileSync(resolve(dir, '.github/copilot-instructions.md'), '');
    return dir;
  }

  // Absolute entry path: these run with cwd set to the fixture, so the relative
  // `node cli/index.js` that run() uses would not resolve.
  function runAuditIn(dir) {
    // argv, no shell: a space or quote in the checkout path cannot split the command. A spawn
    // error, a timeout or a signal is named rather than folded into an exit status, and stderr is
    // returned so each assertion below quotes it when the status is not the one expected. The
    // old execSync helper wrote stderr to the test output after every run, unattached to a test.
    const auditRun = spawnSync(process.execPath, [cliEntry, 'audit', '--source', ROOT],
      { cwd: dir, encoding: 'utf8', timeout: 10000 });
    assert.equal(auditRun.error, undefined, `audit did not run to an exit status: ${auditRun.error}\n${auditRun.stderr ?? ''}`);
    assert.equal(auditRun.signal, null, `audit was killed by ${auditRun.signal}\n${auditRun.stderr ?? ''}`);
    return { status: auditRun.status, stderr: auditRun.stderr };
  }

  before(() => {
    tmpRoot = mkdtempSync(resolve(tmpdir(), 'almanac-exit-'));
    mkdirSync(resolve(tmpRoot, 'home'), { recursive: true });

    const clean = project('clean');
    mkdirSync(resolve(clean, '.github/skills'), { recursive: true });
    symlinkSync(realSkill, resolve(clean, '.github/skills/good-skill'));

    // Same fixture as clean, plus one dangling link. That one link is the only
    // difference between CLEAN and FINDINGS.
    const findings = project('findings');
    mkdirSync(resolve(findings, '.github/skills'), { recursive: true });
    symlinkSync(realSkill, resolve(findings, '.github/skills/good-skill'));
    symlinkSync(resolve(tmpRoot, 'no-such-target'),
      resolve(findings, '.github/skills/ghost-skill'));

    // A file where the adapter expects a directory makes readdirSync throw
    // ENOTDIR — a real adapter crash rather than a synthesised one.
    const crashed = project('crashed');
    writeFileSync(resolve(crashed, '.github/skills'), 'not a directory');

    savedHome = process.env.HOME;
    process.env.HOME = resolve(tmpRoot, 'home');
    // os.homedir() reads USERPROFILE on win32, so the home is pinned there too (#1071).
    savedUserProfile = process.env.USERPROFILE;
    process.env.USERPROFILE = resolve(tmpRoot, 'home');
    // #604: resolveHermesHome() reads HERMES_HOME first, and on win32 probes
    // %LOCALAPPDATA%\hermes — a dev machine carrying either (this very
    // integration ran on one) would leak a real Hermes home into the fixture
    // and flip the exit-code reduction. Both are pinned to the fixture home.
    savedHermesHome = process.env.HERMES_HOME;
    savedLocalAppData = process.env.LOCALAPPDATA;
    process.env.HERMES_HOME = resolve(tmpRoot, 'home', '.hermes');
    delete process.env.LOCALAPPDATA;
    // pi's directory follows $PI_CODING_AGENT_DIR wherever the CLI runs, so a
    // caller's value would outlive the pinned home (#1075).
    savedPiAgentDir = process.env.PI_CODING_AGENT_DIR;
    delete process.env.PI_CODING_AGENT_DIR;
  });

  after(() => {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = savedUserProfile;
    if (savedHermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = savedHermesHome;
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    if (savedPiAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = savedPiAgentDir;
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('exits CLEAN when every link resolves', () => {
    const audit = runAuditIn(resolve(tmpRoot, 'clean'));
    assert.equal(audit.status, AUDIT_EXIT.CLEAN, audit.stderr);
  });

  it('exits FINDINGS when an adapter reports a dangling symlink', () => {
    const audit = runAuditIn(resolve(tmpRoot, 'findings'));
    assert.equal(audit.status, AUDIT_EXIT.FINDINGS, audit.stderr);
  });

  it('exits CRASHED when an adapter throws', () => {
    const audit = runAuditIn(resolve(tmpRoot, 'crashed'));
    assert.equal(audit.status, AUDIT_EXIT.CRASHED, audit.stderr);
  });
});

// ── npm package root (#606) ──────────────────────────────────────
//
// The npm-installed CLI could not find the content shipped beside it.
// detectAlmanacRoot() searched the cwd, two `.claude/skills` symlink chains and
// the cwd's ancestors, and never its own package directory, so README Path 3
// (`npm install -g agent-almanac`, then `agent-almanac install …`) failed at its
// third line for every npm user. The fallback fixes that and opens a second
// problem, decided by the maintainer on 2026-10-14: installing FROM a package
// root links into node_modules, which `npm uninstall` removes and `npm update`
// may replace. So every command that installs refuses by default, naming both
// ways forward, and `--from-package link` opts in.
//
// HOME is redirected for every case, in-process and spawned. Strategy 3 traces
// ~/.claude/skills, and on a machine where that is a symlink into a checkout the
// fallback cases would pass at the base commit for the wrong reason.
//
// The package-root fixture is a real directory at
// <tmp>/prefix/lib/node_modules/agent-almanac, the shape `npm install -g
// --prefix` creates, holding a one-skill registry. No `npm pack` runs in this
// file: #670 measured the 10 s per-spawn cap 79% used. The packed-tarball proof
// is a separate script with its own timeout.
describe('npm package root (#606)', () => {
  const cliEntry = resolve(ROOT, 'cli/index.js');
  const totalSkills = Object.values(skillsReg.domains)
    .reduce((sum, domain) => sum + domain.skills.length, 0);
  let tmpRoot;
  let fakeHome;
  let outside;
  let pkgRoot;
  let pkgDrift;
  let pkgNoVersion;
  let cloneRoot;
  let env;

  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');

  // Pinned literally (#606). Both ways forward must be named, and the wording
  // is behaviour: a change to it should go red here and be made on purpose.
  // Each npm command is named with what it does to the links, as measured in
  // review rounds 1 and 2: `npm uninstall` leaves them dangling; `npm update`
  // leaves them resolving to the new version's content under npm's default
  // layout, except a link to an item the new version removed, which dangles,
  // and breaks them under a version-keyed one (`install-strategy=linked`), so
  // it "can" break them and is not said to.
  // Copy is listed before link: the safer of the two out of a package (D5).
  const refusal = (root) =>
    `ERROR: Not installing from the npm package at ${root}: \`npm uninstall\` leaves ` +
    'links into node_modules dangling, and `npm update` can break them or silently ' +
    'change the content under them.\n' +
    '    Either install from a clone:      --source <clone>\n' +
    '    or copy out of the package:       --from-package copy\n' +
    '    or link into the package anyway:  --from-package link';
  // The refusal is the last thing the command prints, so it is pinned at the
  // end of stderr: a fifth line, a tail on the fourth, or a line printed
  // after it all go red. `stderr.includes(refusal(root))` was open at the end
  // and let a fifth line through (review round 1, AD-2). reporter.error()
  // puts two spaces before the first line.
  const assertRefusal = (stderr, root) =>
    assert.deepEqual(stderr.split('\n').slice(-5), [...`  ${refusal(root)}`.split('\n'), ''], `the refusal is not the end of stderr:\n${stderr}`);
  // The warning names what audit can and cannot see (review round 2, R2-2):
  // `npm uninstall -g` removes the `agent-almanac` command with the package,
  // so the audit that would report the dangling links is gone too. It then
  // names the remover, one clause for install, sync and gather, each measured
  // to leave 0 links before `npm uninstall -g` against a packed tarball, with
  // a control that leaves them dangling (the maintainer's decision of
  // 2026-10-21). "the same scope and frameworks" is measured too (review
  // round 3, R3-1): without `-g`, `uninstall` skips the links a `-g` install
  // made, and without the install's `-f`, or a directory where `detect` lists
  // the frameworks the install did, it skips the links of a framework it does
  // not detect, under `-g` too. `-f` is named because `uninstall` and
  // `scatter` accept it; only `--from-package` is left out, because
  // `uninstall` rejects it.
  const linkWarning = (root) =>
    `WARN: Linking into the npm package at ${root}. \`npm update\` of ` +
    'agent-almanac can break these links, and `agent-almanac audit` reports ' +
    'any that broke; `npm uninstall` leaves them dangling and removes that ' +
    'command too, so remove them first with the same scope and frameworks ' +
    '(the install\'s `-g`/`--scope` and `-f`; without `-f`, run it where ' +
    '`agent-almanac detect` lists the frameworks the install did): ' +
    '`agent-almanac uninstall <names>`, or `agent-almanac scatter <team>` after `gather`.';

  // The copy mode's NOTE (#606 part 2), one whole stderr line. It carries the
  // link warning's scope, frameworks and every-name clause (critique F6): a
  // bare `audit` after a `-g` copy reads the project scope and reports
  // nothing installed, so the drift warning it promises would fail open.
  const copyNote = (root, version) =>
    `  NOTE: Copying from the npm package at ${root} (agent-almanac ${version}). ` +
    'The copies stay as they are through `npm update` and `npm uninstall`. ' +
    '`agent-almanac audit` warns when this CLI\'s version differs from theirs, and ' +
    '`agent-almanac uninstall <names>` (`agent-almanac scatter <team>` after `gather`) ' +
    'removes a copy only while it is unedited. Run both with the same scope and frameworks ' +
    '(the install\'s `-g`/`--scope` and `-f`; without `-f`, run them where `agent-almanac detect` ' +
    'lists the frameworks the install did), and give `uninstall` every id on the install\'s `+` lines.';
  // The repository's own version: the fixture package records it, so that a
  // copy from it is the no-drift control against the CLI under test.
  const PKG_VERSION = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version;
  const copyLine = `    commit-changes skill (copy, agent-almanac ${PKG_VERSION})`;

  /**
   * Spawn the CLI by absolute path and keep BOTH streams. runAllowFail() keeps
   * stdout only, but reporter.error() and commander's usage errors write to
   * stderr, so a refusal asserted against stdout would match nothing.
   */
  function spawnCli(args, cwd) {
    const res = spawnSync(process.execPath, [cliEntry, ...args],
      { cwd, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
    return { status: res.status, stdout: stripAnsi(res.stdout), stderr: stripAnsi(res.stderr) };
  }

  /** os.homedir() reads $HOME at call time on POSIX; restore it whatever fn does. */
  function withFakeHome(fn) {
    const savedHomeEnv = process.env.HOME;
    process.env.HOME = fakeHome;
    try {
      return fn();
    } finally {
      if (savedHomeEnv === undefined) delete process.env.HOME;
      else process.env.HOME = savedHomeEnv;
    }
  }

  /** A fresh project that both universal and claude-code detect: two symlink adapters. */
  function project(name) {
    const dir = resolve(tmpRoot, name);
    mkdirSync(resolve(dir, '.claude'), { recursive: true });
    return dir;
  }

  /** Every symlink under `dir`, wherever it points: a copy makes none. */
  function symlinksUnder(dir) {
    const found = [];
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const entryPath = resolve(current, entry.name);
        if (entry.isSymbolicLink()) found.push(entryPath);
        else if (entry.isDirectory()) walk(entryPath);
      }
    };
    walk(dir);
    return found;
  }

  /** Every symlink under `dir` whose resolved target has a node_modules path segment. */
  function linksIntoNodeModules(dir) {
    const found = [];
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const entryPath = resolve(current, entry.name);
        if (entry.isSymbolicLink()) {
          const target = resolve(dirname(entryPath), readlinkSync(entryPath));
          if (target.split(/[\\/]+/).includes('node_modules')) found.push(`${entryPath} -> ${target}`);
        } else if (entry.isDirectory()) {
          walk(entryPath);
        }
      }
    };
    walk(dir);
    return found;
  }

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-606-')));
    fakeHome = resolve(tmpRoot, 'home');
    outside = resolve(tmpRoot, 'outside');
    mkdirSync(fakeHome, { recursive: true });
    mkdirSync(outside, { recursive: true });

    pkgRoot = resolve(tmpRoot, 'prefix/lib/node_modules/agent-almanac');
    mkdirSync(resolve(pkgRoot, 'skills/commit-changes'), { recursive: true });
    mkdirSync(resolve(pkgRoot, 'agents'), { recursive: true });
    mkdirSync(resolve(pkgRoot, 'teams'), { recursive: true });
    copyFileSync(resolve(ROOT, 'skills/commit-changes/SKILL.md'),
      resolve(pkgRoot, 'skills/commit-changes/SKILL.md'));
    writeFileSync(resolve(pkgRoot, 'skills/_registry.yml'), [
      'total_skills: 1',
      'domains:',
      '  git:',
      '    description: fixture',
      '    skills:',
      '      - id: commit-changes',
      '        path: commit-changes/SKILL.md',
      '',
    ].join('\n'));
    // An agent and a team, so `gather` has something to install at the base
    // commit: its refusal case then fails there because links were created,
    // not because the team was unknown.
    writeFileSync(resolve(pkgRoot, 'agents/_registry.yml'), [
      'total_agents: 1',
      'agents:',
      '  - id: fixture-agent',
      '    path: agents/fixture-agent.md',
      '    skills:',
      '      - commit-changes',
      '',
    ].join('\n'));
    writeFileSync(resolve(pkgRoot, 'agents/fixture-agent.md'), '---\nname: fixture-agent\n---\n');
    writeFileSync(resolve(pkgRoot, 'teams/_registry.yml'), [
      'total_teams: 1',
      'teams:',
      '  - id: fixture-team',
      '    path: teams/fixture-team.md',
      '    lead: fixture-agent',
      '    members:',
      '      - fixture-agent',
      '',
    ].join('\n'));
    writeFileSync(resolve(pkgRoot, 'teams/fixture-team.md'), '---\nname: fixture-team\n---\n');
    // What `--from-package copy` records in each copy's marker.
    writeFileSync(resolve(pkgRoot, 'package.json'), JSON.stringify({ name: 'agent-almanac', version: PKG_VERSION }));

    // The same package at a version this CLI is not, for audit's drift warning;
    // one whose package.json names no version; and a clone-shaped root that is
    // not an npm package at all.
    pkgDrift = resolve(tmpRoot, 'prefix-drift/lib/node_modules/agent-almanac');
    cpSync(pkgRoot, pkgDrift, { recursive: true });
    writeFileSync(resolve(pkgDrift, 'package.json'), JSON.stringify({ name: 'agent-almanac', version: '0.0.0-drift' }));
    pkgNoVersion = resolve(tmpRoot, 'prefix-noversion/lib/node_modules/agent-almanac');
    cpSync(pkgRoot, pkgNoVersion, { recursive: true });
    writeFileSync(resolve(pkgNoVersion, 'package.json'), JSON.stringify({ name: 'agent-almanac' }));
    cloneRoot = resolve(tmpRoot, 'clone/agent-almanac');
    cpSync(pkgRoot, cloneRoot, { recursive: true });

    env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, HERMES_HOME: resolve(fakeHome, '.hermes') };
    delete env.LOCALAPPDATA;
    delete env.PI_CODING_AGENT_DIR;
  });

  after(() => {
    rmTree(tmpRoot);
  });

  // ── the fallback ──

  it('detectAlmanacRoot falls back to the package it ships in, outside any checkout', () => {
    const found = withFakeHome(() => resolver.detectAlmanacRoot(outside));
    assert.notEqual(found, null, 'no almanac root detected from outside the checkout');
    assert.equal(realpathSync(found), realpathSync(ROOT));
  });

  it('accepts a package root only when it holds skills/_registry.yml', () => {
    const emptyPackage = resolve(tmpRoot, 'empty-package');
    mkdirSync(emptyPackage, { recursive: true });
    assert.equal(withFakeHome(() => resolver.detectAlmanacRoot(outside, { packageRoot: emptyPackage })), null);
    assert.equal(withFakeHome(() => resolver.detectAlmanacRoot(outside, { packageRoot: pkgRoot })), pkgRoot);
  });

  // The fallback is tried LAST, so a checkout that an earlier strategy finds
  // still wins over the package. The test above is the control: with nothing
  // earlier to find, pkgRoot alone answers. Both assertions are needed. From
  // the checkout itself, strategy 1 answers, which catches the fallback moved
  // first. From a subdirectory, strategies 1-3 all miss and only the walk-up
  // (4) finds it, which catches the fallback moved to any place before 4; the
  // first assertion alone lets that mutant survive (review round 1, F3).
  it('a checkout found by an earlier strategy beats the package root', () => {
    const checkout = resolve(tmpRoot, 'checkout-like');
    const sub = resolve(checkout, 'deep/er');
    mkdirSync(resolve(checkout, 'skills'), { recursive: true });
    mkdirSync(sub, { recursive: true });
    writeFileSync(resolve(checkout, 'skills/_registry.yml'), 'total_skills: 0\ndomains: {}\n');
    assert.equal(withFakeHome(() => resolver.detectAlmanacRoot(checkout, { packageRoot: pkgRoot })), checkout,
      'strategy 1 (cwd holds the registry) must beat the package fallback');
    assert.equal(withFakeHome(() => resolver.detectAlmanacRoot(sub, { packageRoot: pkgRoot })), checkout,
      'strategy 4 (walk up from cwd) must beat the package fallback');
  });

  for (const args of [['list'], ['list', '--installed', '-g'], ['audit']]) {
    it(`${args.join(' ')} runs from outside any checkout`, () => {
      const { status, stdout, stderr } = spawnCli(args, outside);
      assert.doesNotMatch(stderr, /Could not detect agent-almanac root/);
      assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
      if (args.length === 1 && args[0] === 'list') {
        // The whole registry: the fallback found this checkout, not a fixture.
        assert.match(stdout, new RegExp(`^${totalSkills} skills:$`, 'm'));
      } else if (args[0] === 'list') {
        assert.match(stdout, /^Installed content:$/m);
      } else {
        assert.match(stdout, /^Audit results:$/m);
      }
    });
  }

  // ── recognising a package root ──

  it('recognises an npm package root by a node_modules path segment', () => {
    const cases = [
      ['/usr/lib/node_modules/agent-almanac', true],
      ['/home/u/.nvm/versions/node/v22.12.0/lib/node_modules/agent-almanac', true],
      ['/home/u/project/node_modules/agent-almanac', true],
      ['/home/u/project/node_modules/.pnpm/agent-almanac@1.9.1/node_modules/agent-almanac', true],
      ['/home/u/.npm/_npx/0123abcd/node_modules/agent-almanac', true],
      ['C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\agent-almanac', true],
      ['/home/u/dev/agent-almanac', false],
      ['/home/u/node_modules_backup/agent-almanac', false],
      ['C:\\dev\\agent-almanac', false],
    ];
    for (const [candidate, expected] of cases) {
      assert.equal(resolver.isNpmPackageRoot(candidate), expected, candidate);
    }
  });

  it('recognises a symlink whose target is an npm package root, and not the checkout', () => {
    const alias = resolve(tmpRoot, 'alias-to-package');
    symlinkSync(pkgRoot, alias);
    assert.equal(resolver.isNpmPackageRoot(alias), true);
    assert.equal(resolver.isNpmPackageRoot(ROOT), false);
  });

  // The other direction, and the shape `npm link` makes: a path inside
  // node_modules that is a symlink to a directory outside any node_modules.
  // Links an install makes point at the spelling given, so they would run
  // through node_modules and dangle once npm removes that symlink. Only the
  // path as given can recognise it; the control proves its real path cannot,
  // so the test cannot pass on the real-path arm (review round 1, F4).
  it('recognises an npm-link-shaped package path whose target is outside node_modules', () => {
    const linkedClone = resolve(tmpRoot, 'linked-clone');
    mkdirSync(linkedClone, { recursive: true });
    const linkedPkg = resolve(tmpRoot, 'linkprefix/lib/node_modules/agent-almanac');
    mkdirSync(dirname(linkedPkg), { recursive: true });
    symlinkSync(linkedClone, linkedPkg);
    // Control: only the given spelling can answer true.
    assert.equal(realpathSync(linkedPkg).split(/[\\/]+/).includes('node_modules'), false, realpathSync(linkedPkg));
    assert.equal(resolver.isNpmPackageRoot(linkedPkg), true);
  });

  // ── install from a package root ──

  it('install from a package root refuses by default and links nothing into node_modules', () => {
    const dir = project('refuse-install');
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes', '--source', pkgRoot], dir);
    assert.deepEqual(linksIntoNodeModules(dir), [], `links into node_modules were created:\n${stdout}`);
    assert.deepEqual(linksIntoNodeModules(fakeHome), []);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    assertRefusal(stderr, pkgRoot);
  });

  // A dry run refuses too: it exists to predict the real run, and a preview
  // listing node_modules links the real run would then refuse to make would be
  // the #607 misdirection. cli/README.md and guardPackageRoot()'s docstring both
  // promise this, so it is pinned rather than left as prose.
  it('a dry run from a package root refuses too', () => {
    const dir = project('refuse-dry-run');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', pkgRoot, '--dry-run'], dir);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    assertRefusal(stderr, pkgRoot);
    assert.doesNotMatch(stdout, /DRY RUN/);
    assert.deepEqual(linksIntoNodeModules(dir), []);
  });

  it('with --from-package link, install links into the package and warns', () => {
    const dir = project('link-install');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', pkgRoot, '--from-package', 'link'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    // stderr, like the refusal: on stdout it would precede `gather --json`'s
    // document and make it unparseable (review round 1, F2).
    assert.ok(stderr.includes(linkWarning(pkgRoot)), `link warning missing from stderr:\n${stderr}`);
    assert.ok(!stdout.includes('Linking into the npm package'), `link warning leaked to stdout:\n${stdout}`);
    for (const link of ['.agents/skills/commit-changes', '.claude/skills/commit-changes']) {
      const linkPath = resolve(dir, link);
      assert.ok(existsSync(linkPath), `${link} was not created or does not resolve`);
      assert.equal(realpathSync(linkPath), realpathSync(resolve(pkgRoot, 'skills/commit-changes')));
    }
    // Control row: the walker the refusal cases rely on does see these links.
    assert.equal(linksIntoNodeModules(dir).length, 2, linksIntoNodeModules(dir).join('\n'));
  });

  it('rejects a --from-package mode that is not implemented, before linking anything', () => {
    const dir = project('unknown-mode');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', pkgRoot, '--from-package', 'hardlink'], dir);
    assert.deepEqual(symlinksUnder(dir), [], stdout);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    assert.ok(stderr.includes("error: option '--from-package <mode>' argument 'hardlink' is invalid. Allowed choices are copy, link."), stderr);
  });

  // Pinned whole, with the whitespace commander wraps it with collapsed: the
  // help is where a user reads what each mode does to their files.
  it('install, gather and sync offer --from-package with both modes, copy first; install says what --force keeps', () => {
    const fromPackageHelp = '--from-package <mode> Install even though the content root is an npm package ' +
      '(inside node_modules), which is refused by default. copy: copy into each framework\'s folder, marked ' +
      'so that uninstall checks that a copy is unedited before removing it; the copies outlast npm update ' +
      'and npm uninstall. ' +
      'link: symlink into the package; npm update or npm uninstall can break the links (choices: "copy", "link")';
    for (const command of ['install', 'gather', 'sync']) {
      const { status, stdout } = spawnCli([command, '--help'], outside);
      assert.equal(status, 0, `${command} --help exited ${status}`);
      const help = stdout.replace(/\s+/g, ' ');
      assert.ok(help.includes(fromPackageHelp), `${command} --help:\n${stdout}`);
      if (command === 'install') {
        // Bounded on the right by the next option commander prints, so a tail
        // on the text goes red too (review round 1, AD-2).
        assert.ok(help.includes('--force Replace existing content: a link, whoever made it, or a copy you have not edited, ' +
          'with the OS, editor and Python cache files in it and any directory holding nothing else. ' +
          'Where agent-almanac links or copies, any other file or directory it did not make is kept, ' +
          'though a change saved to a copy while --force checks it can be replaced --source <path> '), stdout);
      }
    }
  });

  it('gather refuses from a package root too', () => {
    const dir = project('refuse-gather');
    const { status, stdout, stderr } = spawnCli(['gather', 'fixture-team', '--quiet', '--source', pkgRoot], dir);
    assert.deepEqual(linksIntoNodeModules(dir), [], `links into node_modules were created:\n${stdout}`);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    assertRefusal(stderr, pkgRoot);
  });

  // `--from-package link` is the documented way to keep the old behaviour, so it
  // must not break the one machine-readable output among the gated commands.
  // The project has only `.claude/`, whose adapters print no installer warnings,
  // so any stdout pollution here is the link warning's.
  it('gather --json --from-package link keeps stdout a JSON document and warns on stderr', () => {
    const dir = project('link-gather-json');
    const { status, stdout, stderr } = spawnCli(
      ['gather', 'fixture-team', '--json', '--source', pkgRoot, '--from-package', 'link'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    let doc;
    assert.doesNotThrow(() => { doc = JSON.parse(stdout); }, `stdout is not one JSON document:\n${stdout}`);
    assert.equal(doc.team, 'fixture-team');
    assert.ok(stderr.includes(linkWarning(pkgRoot)), `link warning missing from stderr:\n${stderr}`);
  });

  it('sync refuses from a package root too', () => {
    const dir = project('refuse-sync');
    writeFileSync(resolve(dir, 'agent-almanac.yml'), 'skills:\n  - commit-changes\n');
    const { status, stdout, stderr } = spawnCli(['sync', '--source', pkgRoot], dir);
    assert.deepEqual(linksIntoNodeModules(dir), [], `links into node_modules were created:\n${stdout}`);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    assertRefusal(stderr, pkgRoot);
  });

  it('a read-only command still runs from a package root', () => {
    const { status, stdout, stderr } = spawnCli(['list', '--source', pkgRoot], outside);
    assert.equal(status, 0, `exit ${status}\n${stderr}`);
    assert.match(stdout, /^1 skills:$/m);
  });

  // ── --from-package copy (#606 part 2) ──
  //
  // Wiring and output only: what a copy holds, and what removes it, is pinned
  // in-process in the "copy placement" blocks below.

  it('with --from-package copy, install copies, notes it on stderr only, makes no link, and list marks each copy', () => {
    const dir = project('copy-install');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', pkgRoot, '--from-package', 'copy'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    assert.ok(stderr.split('\n').includes(copyNote(pkgRoot, PKG_VERSION)), `the NOTE is not a whole stderr line:\n${stderr}`);
    assert.ok(!stdout.includes('Copying from'), `the NOTE leaked to stdout:\n${stdout}`);
    for (const [entry, adapter] of [['.agents/skills/commit-changes', 'universal'], ['.claude/skills/commit-changes', 'claude-code']]) {
      const entryPath = resolve(dir, entry);
      assert.equal(lstatSync(entryPath).isDirectory(), true, `${entry} is not a real directory`);
      assert.equal(readFileSync(resolve(entryPath, 'SKILL.md'), 'utf8'),
        readFileSync(resolve(pkgRoot, 'skills/commit-changes/SKILL.md'), 'utf8'));
      assert.ok(stdout.split('\n').includes(`  + commit-changes [${adapter}] ${entryPath}`), stdout);
    }
    assert.deepEqual(symlinksUnder(dir), [], 'a copy makes no link at all');

    const listed = spawnCli(['list', '--installed', '--source', pkgRoot], dir);
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(listed.stdout.split('\n').filter((line) => line === copyLine).length, 2,
      `both frameworks' sections mark the copy:\n${listed.stdout}`);
  });

  it('audit warns, and exits 0, when a copy\'s version differs from this CLI\'s', () => {
    const dir = project('copy-drift');
    const copied = spawnCli(['install', 'commit-changes', '--source', pkgDrift, '--from-package', 'copy'], dir);
    assert.equal(copied.status, 0, copied.stderr);
    // No --source: the reference is the CLI's own package, whatever root it finds.
    const { status, stdout, stderr } = spawnCli(['audit'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const drift = `WARN 1 copy from agent-almanac 0.0.0-drift, while this CLI is agent-almanac ${PKG_VERSION}: commit-changes`;
    for (const section of ['Claude Code', 'Universal (.agents/)']) {
      const lines = auditSection(stdout, section).split('\n').map((line) => line.trim());
      assert.ok(lines.includes(drift), `${section} lacks ${JSON.stringify(drift)}:\n${stdout}`);
    }
  });

  it('uninstall removes an unedited copy, keeps an edited one naming the file, and exits 0', () => {
    const dir = project('copy-uninstall');
    const installed = spawnCli(['install', 'commit-changes', '--source', pkgRoot, '--from-package', 'copy'], dir);
    assert.equal(installed.status, 0, installed.stderr);
    const kept = resolve(dir, '.claude/skills/commit-changes');
    writeFileSync(resolve(kept, 'SKILL.md'), `${readFileSync(resolve(kept, 'SKILL.md'), 'utf8')}my own line\n`);
    const { status, stdout, stderr } = spawnCli(['uninstall', 'commit-changes', '--source', pkgRoot], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const lines = stdout.split('\n');
    assert.ok(lines.includes(`  - commit-changes [universal] ${resolve(dir, '.agents/skills/commit-changes')}`), stdout);
    assert.ok(lines.includes(`  = commit-changes [claude-code] ${kept}  edited since it was copied (modified: SKILL.md); kept, delete it by hand to remove it`), stdout);
    assert.equal(existsSync(resolve(dir, '.agents/skills/commit-changes')), false);
    assert.match(readFileSync(resolve(kept, 'SKILL.md'), 'utf8'), /my own line\n$/);
  });

  // #1006: pi reads both .pi/skills/ and the universal adapter's
  // .agents/skills/, so a copy install into a pi project writes a copy into
  // each. Measured with pi 1.4.0: it loads the .pi/skills/ one and reports a
  // name collision for the other. Accepted and documented rather than
  // avoided, as for claude-code, cursor, gemini and vibe; pinned here so the
  // documented overlap stays true.
  it('install --from-package copy into a pi project copies into both .pi/skills/ and .agents/skills/ (#1006)', () => {
    const dir = resolve(tmpRoot, 'copy-pi-overlap');
    mkdirSync(resolve(dir, '.pi'), { recursive: true });
    const { status, stdout, stderr } = spawnCli(['install', 'commit-changes', '--source', pkgRoot, '--from-package', 'copy'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    for (const base of ['.agents/skills', '.pi/skills']) {
      const copy = resolve(dir, base, 'commit-changes');
      assert.equal(existsSync(copy) && lstatSync(copy).isDirectory(), true, `${base}: no copied directory\n${stdout}`);
      assert.equal(existsSync(resolve(copy, placement.COPY_MARKER)), true, `${base}: no copy marker`);
    }
    assert.deepEqual(symlinksUnder(dir), []);
  });

  it('gather --json --from-package copy keeps stdout one document; scatter removes the copies, or names the edited one it kept', () => {
    for (const editFirst of [false, true]) {
      const dir = project(`copy-gather-${editFirst ? 'edited' : 'clean'}`);
      const gathered = spawnCli(['gather', 'fixture-team', '--json', '--source', pkgRoot, '--from-package', 'copy'], dir);
      assert.equal(gathered.status, 0, `exit ${gathered.status}\n${gathered.stdout}\n${gathered.stderr}`);
      let doc;
      assert.doesNotThrow(() => { doc = JSON.parse(gathered.stdout); }, `stdout is not one JSON document:\n${gathered.stdout}`);
      assert.equal(doc.team, 'fixture-team');
      assert.ok(gathered.stderr.split('\n').includes(copyNote(pkgRoot, PKG_VERSION)), gathered.stderr);
      const skill = resolve(dir, '.claude/skills/commit-changes');
      assert.equal(lstatSync(skill).isDirectory(), true);
      assert.equal(lstatSync(resolve(dir, '.claude/agents')).isDirectory(), true, 'the agents directory is copied too');
      assert.deepEqual(symlinksUnder(dir), []);
      if (editFirst) writeFileSync(resolve(skill, 'notes.md'), USER_CONTENT);

      const scattered = spawnCli(['scatter', 'fixture-team', '-y', '--json', '--source', pkgRoot], dir);
      assert.equal(scattered.status, 0, `exit ${scattered.status}\n${scattered.stdout}\n${scattered.stderr}`);
      assert.deepEqual(JSON.parse(scattered.stdout).copiesKept, editFirst ? ['commit-changes'] : [], `edited first: ${editFirst}`);
      // Nothing failed, so nothing is named as failed: an edited copy that is
      // kept is not a failure (#999, review round 1).
      assert.deepEqual(scattered.stderr.split('\n').filter((line) => line.startsWith('  ! ')), [], `edited first: ${editFirst}: nothing failed\n${scattered.stderr}`);
      assert.equal(existsSync(resolve(dir, '.agents/skills/commit-changes')), false);
      assert.equal(existsSync(resolve(dir, '.claude/agents')), false);
      assert.equal(existsSync(skill), editFirst, `edited first: ${editFirst}`);
    }
  });

  it('gather --from-package copy names, on stderr, a link it kept, under --json and --json --quiet', () => {
    // gather never passes --force, so an existing link stays (#993 §3); its
    // JSON says only "skipped". Under --json --quiet too: --json takes the
    // output first, so printResults() never runs, and the note was printed on
    // neither stream (#1003).
    for (const flags of [['--json'], ['--json', '--quiet']]) {
      const dir = project(`copy-gather-link${flags.join('')}`);
      const link = resolve(dir, '.claude/skills/commit-changes');
      const target = resolve(pkgRoot, 'skills/commit-changes');
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(target, link);
      const { status, stdout, stderr } = spawnCli(['gather', 'fixture-team', ...flags, '--source', pkgRoot, '--from-package', 'copy'], dir);
      assert.equal(status, 0, `${flags.join(' ')}: exit ${status}\n${stdout}\n${stderr}`);
      assert.doesNotThrow(() => JSON.parse(stdout), `${flags.join(' ')}:\n${stdout}`);
      const note = `  NOTE: commit-changes [claude-code] ${link}: a link is here (-> ${target}); ` +
        '`install --force --from-package copy` replaces it with a copy';
      assert.equal(stderr.split('\n').filter((line) => line === note).length, 1, `${flags.join(' ')}: the note, once:\n${stderr}`);
      assert.equal(lstatSync(link).isSymbolicLink(), true);
    }
  });

  it('gather --quiet without --json names a kept link with its result, on stdout only', () => {
    // printResults() prints the note on the result's line, so the stderr loop
    // must stay silent here, or the note is printed twice (#1003; review round 1, P-2).
    const dir = project('copy-gather-link-quiet');
    const link = resolve(dir, '.claude/skills/commit-changes');
    const target = resolve(pkgRoot, 'skills/commit-changes');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);
    const { status, stdout, stderr } = spawnCli(['gather', 'fixture-team', '--quiet', '--source', pkgRoot, '--from-package', 'copy'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const note = `a link is here (-> ${target}); \`install --force --from-package copy\` replaces it with a copy`;
    assert.equal(stdout.split('\n').filter((line) => line === `  = commit-changes [claude-code] ${link}  ${note}`).length, 1, stdout);
    assert.equal(stderr.split('\n').filter((line) => line.includes(note)).length, 0, stderr);
  });

  it('gather without --json or --quiet names a kept link on stderr, once', () => {
    // The ceremony says only "skipped", so the note loop is the one place the
    // kept link is named. The test above pins the loop's --quiet half.
    const dir = project('copy-gather-link-plain');
    const link = resolve(dir, '.claude/skills/commit-changes');
    const target = resolve(pkgRoot, 'skills/commit-changes');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);
    const { status, stdout, stderr } = spawnCli(['gather', 'fixture-team', '--source', pkgRoot, '--from-package', 'copy'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const note = `  NOTE: commit-changes [claude-code] ${link}: a link is here (-> ${target}); ` +
      '`install --force --from-package copy` replaces it with a copy';
    assert.equal(stderr.split('\n').filter((line) => line === note).length, 1, stderr);
    assert.equal(lstatSync(link).isSymbolicLink(), true);
  });

  // Review round 1, F5: three paths of the copy wiring that no test pinned.

  it('a second gather --from-package copy over the same copies prints no NOTE for them', () => {
    // A copy already at this version is not news: only the copy mode's own NOTE.
    const dir = project('copy-gather-twice');
    const args = ['gather', 'fixture-team', '--json', '--source', pkgRoot, '--from-package', 'copy'];
    const first = spawnCli(args, dir);
    assert.equal(first.status, 0, `exit ${first.status}\n${first.stdout}\n${first.stderr}`);
    const second = spawnCli(args, dir);
    assert.equal(second.status, 0, `exit ${second.status}\n${second.stdout}\n${second.stderr}`);
    assert.deepEqual(second.stderr.split('\n').filter((line) => line.startsWith('  NOTE:')), [copyNote(pkgRoot, PKG_VERSION)],
      second.stderr);
  });

  it('scatter without --json names the practice whose edited copy it kept', () => {
    const dir = project('copy-scatter-plain');
    const gathered = spawnCli(['gather', 'fixture-team', '--json', '--source', pkgRoot, '--from-package', 'copy'], dir);
    assert.equal(gathered.status, 0, `exit ${gathered.status}\n${gathered.stdout}\n${gathered.stderr}`);
    writeFileSync(resolve(dir, '.claude/skills/commit-changes/notes.md'), USER_CONTENT);
    const scattered = spawnCli(['scatter', 'fixture-team', '-y', '--source', pkgRoot], dir);
    assert.equal(scattered.status, 0, `exit ${scattered.status}\n${scattered.stdout}\n${scattered.stderr}`);
    assert.ok(scattered.stdout.split('\n').includes('  1 practice stays where it was changed: commit-changes.'), scattered.stdout);
    assert.equal(existsSync(resolve(dir, '.claude/skills/commit-changes/notes.md')), true);
  });

  it('scatter names each removal that failed, once, on stderr, or with its result under --quiet without --json (#999)', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
    // A junk-only directory keeps a copy unedited, and at 0o555 the file in it
    // cannot be deleted: discard() moves the copy into a staging directory,
    // cannot delete that, and throws an error naming it. The ceremony's list
    // and --json's skillsRemoved come from the plan and carry no failure, so
    // before #999 only --quiet printed the error, and the copy was left where
    // no listing shows it. Both copies get the junk, so two removals fail:
    // every `  ! ` line is counted, which pins
    // "each" (both named) and "only failures" (nothing else named). printResults()
    // prints the failures with the results under --quiet, unless --json takes
    // the output, so `--json --quiet` names them on stderr like the rest
    // (review round 1). --quiet runs first: it printed the errors before #999
    // too, so it proves the matcher.
    for (const mode of [['--quiet'], [], ['--ceremonial'], ['--json'], ['--json', '--quiet']]) {
      const label = mode.join(' ') || 'ceremony';
      const dir = project(`copy-scatter-failed-${label.replace(/--/g, '').replace(/ /g, '-')}`);
      const gathered = spawnCli(['gather', 'fixture-team', '--json', '--source', pkgRoot, '--from-package', 'copy'], dir);
      assert.equal(gathered.status, 0, `exit ${gathered.status}\n${gathered.stdout}\n${gathered.stderr}`);
      const bases = [['universal', resolve(dir, '.agents/skills')], ['claude-code', resolve(dir, '.claude/skills')]];
      for (const [, base] of bases) {
        const junkDir = resolve(base, 'commit-changes/junkdir');
        mkdirSync(junkDir);
        writeFileSync(resolve(junkDir, '.DS_Store'), 'x');
        chmodSync(junkDir, 0o555);
      }
      try {
        const scattered = spawnCli(['scatter', 'fixture-team', '-y', ...mode, '--source', pkgRoot], dir);
        assert.equal(scattered.status, 0, `${label}: exit ${scattered.status}\n${scattered.stdout}\n${scattered.stderr}`);
        if (mode.includes('--json')) {
          assert.doesNotThrow(() => JSON.parse(scattered.stdout), `${label}: stdout is not one JSON document:\n${scattered.stdout}`);
        }
        const failures = bases.map(([adapter, base]) => {
          const staging = readdirSync(base).filter((name) => name.startsWith('.agent-almanac-staging-'));
          assert.equal(staging.length, 1, `${label} [${adapter}]: ${staging}`);
          const tail = `; ${resolve(base, 'commit-changes')} has left its install path, ` +
            `and what is left of it is in ${resolve(base, staging[0])}: delete that by hand`;
          return (line) => line.startsWith(`  ! commit-changes [${adapter}] `) && line.endsWith(tail);
        });
        const bangs = (text) => text.split('\n').filter((line) => line.startsWith('  ! '));
        const withResults = mode.includes('--quiet') && !mode.includes('--json');
        const [printedOn, silentOn] = withResults ? [scattered.stdout, scattered.stderr] : [scattered.stderr, scattered.stdout];
        const output = `stdout:\n${scattered.stdout}\nstderr:\n${scattered.stderr}`;
        for (const named of failures) {
          assert.equal(bangs(printedOn).filter(named).length, 1, `${label}: a failed removal is not named once where it should be\n${output}`);
        }
        assert.equal(bangs(printedOn).length, failures.length, `${label}: a \`!\` line names something that did not fail\n${output}`);
        assert.deepEqual(bangs(silentOn), [], `${label}: a failed removal is named on the other stream too\n${output}`);
      } finally {
        execSync(`chmod -R u+w "${dir}"`);
      }
    }
  });

  it('scatter --json lists the copies it kept in sorted order', () => {
    // Two edited copies whose results arrive out of order: the agent lists
    // commit-changes before a-first-skill (review round 1, F8).
    const pkgTwo = resolve(tmpRoot, 'prefix-two/lib/node_modules/agent-almanac');
    cpSync(pkgRoot, pkgTwo, { recursive: true });
    mkdirSync(resolve(pkgTwo, 'skills/a-first-skill'));
    writeFileSync(resolve(pkgTwo, 'skills/a-first-skill/SKILL.md'), '---\nname: a-first-skill\n---\nsecond fixture skill\n');
    writeFileSync(resolve(pkgTwo, 'skills/_registry.yml'), [
      'total_skills: 2',
      'domains:',
      '  git:',
      '    description: fixture',
      '    skills:',
      '      - id: commit-changes',
      '        path: commit-changes/SKILL.md',
      '      - id: a-first-skill',
      '        path: a-first-skill/SKILL.md',
      '',
    ].join('\n'));
    writeFileSync(resolve(pkgTwo, 'agents/_registry.yml'), [
      'total_agents: 1',
      'agents:',
      '  - id: fixture-agent',
      '    path: agents/fixture-agent.md',
      '    skills:',
      '      - commit-changes',
      '      - a-first-skill',
      '',
    ].join('\n'));
    const dir = project('copy-scatter-sorted');
    const gathered = spawnCli(['gather', 'fixture-team', '--json', '--source', pkgTwo, '--from-package', 'copy'], dir);
    assert.equal(gathered.status, 0, `exit ${gathered.status}\n${gathered.stdout}\n${gathered.stderr}`);
    for (const id of ['commit-changes', 'a-first-skill']) {
      writeFileSync(resolve(dir, `.claude/skills/${id}/notes.md`), USER_CONTENT);
    }
    const scattered = spawnCli(['scatter', 'fixture-team', '-y', '--json', '--source', pkgTwo], dir);
    assert.equal(scattered.status, 0, `exit ${scattered.status}\n${scattered.stdout}\n${scattered.stderr}`);
    assert.deepEqual(JSON.parse(scattered.stdout).copiesKept, ['a-first-skill', 'commit-changes']);
  });

  it('sync and an install from a manifest copy too', () => {
    for (const command of ['sync', 'install']) {
      const dir = project(`copy-${command}-manifest`);
      writeFileSync(resolve(dir, 'agent-almanac.yml'), 'skills:\n  - commit-changes\n');
      const { status, stdout, stderr } = spawnCli([command, '--source', pkgRoot, '--from-package', 'copy'], dir);
      assert.equal(status, 0, `${command}: exit ${status}\n${stdout}\n${stderr}`);
      for (const entry of ['.agents/skills/commit-changes', '.claude/skills/commit-changes']) {
        assert.equal(placement.readOwnedMarker(resolve(dir, entry))?.package.version, PKG_VERSION, `${command}: ${entry}`);
      }
    }
  });

  it('copy refuses a content root that is not an npm package, and makes nothing', () => {
    // Linking instead would downgrade an explicit request for copies (D6, refined).
    const dir = project('copy-from-clone');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', cloneRoot, '--from-package', 'copy'], dir);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    const line = `  ERROR: Not copying from ${cloneRoot}: it is not an npm package, and \`--from-package copy\` copies ` +
      'only out of one. Without `--from-package`, install links to it.';
    assert.ok(stderr.split('\n').includes(line), stderr);
    assert.deepEqual(readdirSync(dir), ['.claude']);
  });

  it('link on a content root that is not an npm package says it has no effect, and links as usual', () => {
    const dir = project('link-from-clone');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', cloneRoot, '--from-package', 'link'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const line = `  NOTE: --from-package link has no effect: ${cloneRoot} is not an npm package; linking as usual.`;
    assert.ok(stderr.split('\n').includes(line), stderr);
    assert.equal(realpathSync(resolve(dir, '.claude/skills/commit-changes')), realpathSync(resolve(cloneRoot, 'skills/commit-changes')));
  });

  it('copy refuses a package whose package.json names no version, and makes nothing', () => {
    const dir = project('copy-no-version');
    const { status, stdout, stderr } = spawnCli(
      ['install', 'commit-changes', '--source', pkgNoVersion, '--from-package', 'copy'], dir);
    assert.equal(status, 1, `exit ${status}\n${stdout}\n${stderr}`);
    const line = `  ERROR: Cannot copy from ${pkgNoVersion}: its package.json names no package and version to record. ` +
      'Use --source <clone> or --from-package link.';
    assert.ok(stderr.split('\n').includes(line), stderr);
    assert.deepEqual(readdirSync(dir), ['.claude']);
  });

  it('scatter\'s ceremony names a practice whose edited copy it kept', () => {
    const agents = [{ id: 'fixture-agent', lead: true, skills: ['commit-changes', 'other-skill'] }];
    const results = { removed: ['commit-changes', 'other-skill'], kept: [], keptAgents: [], keptEdited: ['commit-changes'] };
    const plain = captureWarnings(() => campfire.printScatter({ teamId: 'fixture-team', agents, results }));
    assert.ok(plain.includes('1 practice stays where it was changed: commit-changes.'), plain.join('\n'));
    const ceremonial = captureWarnings(() => campfire.printScatter({ teamId: 'fixture-team', agents, results, ceremonial: true }));
    assert.ok(ceremonial.includes('✦ commit-changes stays — changed since it was copied'), ceremonial.join('\n'));
    assert.ok(ceremonial.includes('✦ other-skill scatters'), ceremonial.join('\n'));
  });
});

// ── Adapter audits: broken symlink detection (#438, #445) ────────
//
// Every adapter that installs content as a symlink must report a dangling one
// as an error, and must not count it as installed. Before #438, six of them
// returned `errors: []` outright, so a half-destroyed install audited clean.
// opencode did report the error but still counted the dangling item in `ok`;
// #445 aligned it, so all nine then split valid from broken the same way; pi
// (#1006), the tenth, and antigravity (#1129), the eleventh, do too.
//
// Eleven adapters split, and this block holds TEN cases. claude-code is the one
// left out — and NOT because it is covered. Its direct audit test above (#373)
// exercises only the healthy path: it audits the real repository root, builds no
// dangling link, and asserts `errors` is EMPTY, which is exactly what a
// regression would also produce. Deleting its broken-skill-symlink push
// (claude-code.js:199) fails nothing — measured with a deletion mutant. It has a
// second broken branch at :203 that was not mutated; #823 carries both.
//
// Both numbers in this paragraph's first sentence — eleven, and TEN — are prose
// that no tool reads. pi, the tenth symlink-installing adapter, did join
// uncovered, as this paragraph predicted, until review round 1 of #1006 added
// its row; a twelfth would too, the shape #447 had. Gating them is #824.
//
// universal, pi and antigravity are the odd ones here: alone among the eleven they ENUMERATE
// the broken ids in the error rather than only counting them (the
// `broken.map(b => b.id)` in each adapter's errors.push — cited by expression,
// because a line number here was already wrong once: #607 moved the push and
// the citation did not follow). Their cases therefore pin the id list, not just
// the number — dropping `.map(b => b.id).join(', ')` would keep the count right
// and still go red (#447).
//
// `1 broken skill symlinks` (five rows) and `1 broken links` (opencode) each
// disagree with themselves on number, as do the ok strings `1 skills installed`,
// `1 items installed`, `1 skills in workspace` and pi's `1 skills installed in
// <dir>`. All of it is pinned
// DELIBERATELY — the string is behaviour, so a pluralisation fix should go red
// here and be made on purpose rather than slipping through unnoticed.
//
// Each case builds one valid link and at least one dangling one, and asserts the
// error and the exact ok string, so neither a regression to `errors: []` nor a
// drift back to counting totals passes. Seven rows assert the error as an exact
// string; universal and pi supply `errAssert` instead — each needs two dangling
// links for the join to be observable, and their order is not promised (see
// twoGhostsEnumerated).
// hermes builds two of each, one pair per content type. The wording differs
// by design and follows what each installs: "broken skill symlinks" where only
// skills are linked, "broken links" for hermes and opencode, which link agents
// too.
//
// `openclaw` resolves its target from `homedir()` rather than a project dir,
// so HOME is redirected into the fixture for the whole block. That also pins
// `vibe`, whose agents dir is home-based — without it, a real ~/.vibe/agents
// on the dev machine would leak .toml entries into the counts.
//
// `hermes` is steered by HERMES_HOME instead (#604), and its fixture lives
// OUTSIDE the redirected HOME on purpose. Pinning it at `<fakeHome>/.hermes`
// would make the env path and the old `homedir()/.hermes` path byte-identical
// on POSIX, so this case would pass just as well against the wiring #604
// replaced — a hermeticity fix that reads as coverage without being any. The
// separate root is what makes reverting hermes.js or detector.js go red here.
describe('adapter audits detect broken symlinks', () => {
  const tmpRoot = resolve(ROOT, '.tmp-test-audit');
  const fakeHome = resolve(tmpRoot, 'home');
  // Deliberately NOT under fakeHome — see the note above the describe.
  const hermesHome = resolve(tmpRoot, 'hermes-env-home');
  const realSkill = resolve(ROOT, 'skills/commit-changes');
  const realAgent = resolve(ROOT, 'agents/code-reviewer.md');
  let savedHome;

  // universal and pi enumerate the broken ids; every other adapter only counts
  // them.
  //
  // TWO dangling links, not one. With a single id there is nothing to join, so
  // `join(', ')` and `join('; ')` produce identical output and a separator
  // mutant SURVIVES — measured, before universal's row was widened. One id pins
  // an id; it does not pin an enumeration.
  //
  // The assertion splits on ', ' and compares as a set. Splitting is what pins
  // the separator: under `join('; ')` the split yields one element and the
  // deepEqual fails. Comparing as a set is what keeps it honest about order —
  // each adapter enumerates in readdirSync order, which is not specified, so an
  // exact two-id string would be asserting something neither promises.
  const twoGhostsEnumerated = (errors) => {
    assert.equal(errors.length, 1, `expected one error, got: ${JSON.stringify(errors)}`);
    const enumerated = /^2 broken symlinks: (.+)$/.exec(errors[0]);
    assert.ok(enumerated, `unexpected error shape: ${errors[0]}`);
    assert.deepEqual(enumerated[1].split(', ').sort(), ['ghost-skill', 'ghost-skill-2']);
  };

  // path: where the adapter looks, relative to its own base (project or home).
  const cases = [
    { name: 'copilot', base: 'project', dir: '.github/skills', ok: '1 skills installed', err: '1 broken skill symlinks', audit: (d) => new CopilotAdapter().audit(d) },
    { name: 'cursor', base: 'project', dir: '.cursor/skills', ok: '1 items installed', err: '1 broken skill symlinks', audit: (d) => new CursorAdapter().audit(d) },
    { name: 'gemini', base: 'project', dir: '.gemini/skills', ok: '1 skills installed', err: '1 broken skill symlinks', audit: (d) => new GeminiAdapter().audit(d) },
    { name: 'vibe', base: 'project', dir: '.vibe/skills', ok: '1 items installed', err: '1 broken skill symlinks', audit: (d) => new VibeAdapter().audit(d, 'project') },
    // hermes symlinks agents as well as skills, from two independent
    // expressions (hermes.js:88 and :97). Covering only the skills dir would
    // leave the agent branch dead under test — reverting it would stay green
    // while a dangling ~/.hermes/agents/<id>.md audited clean, which is the
    // #438 defect surviving in the content type this adapter's "broken links"
    // wording exists to describe.
    { name: 'hermes', base: 'hermes-home', dir: 'skills/general', agentDir: 'agents', ok: '2 items installed', err: '2 broken links', audit: () => new HermesAdapter().audit() },
    { name: 'openclaw', base: 'home', dir: '.openclaw/workspace', ok: '1 skills in workspace', err: '1 broken skill symlinks', audit: () => new OpenClawAdapter().audit(ROOT, 'project') },
    // opencode already reported broken links before #438; #445 aligned its ok
    // line to valid-only like the rest. One dir is enough here: unlike hermes,
    // its skills and agents flow through the same expression (opencode.js:82).
    { name: 'opencode', base: 'project', dir: '.opencode/skills', ok: '1 items installed', err: '1 broken links', audit: (d) => new OpenCodeAdapter().audit(d, 'project') },
    {
      name: 'universal', base: 'project', dir: '.agents/skills',
      extraGhosts: ['ghost-skill-2'],
      ok: '1 skills installed',
      errAssert: twoGhostsEnumerated,
      // 'project' is explicit, not load-bearing: _targetBase() returns the project
      // path for any scope that is not 'global', so audit(d) behaves identically
      // here — that mutant survives, measured. Passed anyway so the row states its
      // scope instead of leaning on a default that could change.
      audit: (d) => new UniversalAdapter().audit(d, 'project'),
    },
    // pi's ok line names the directory it read (#1006), so it is computed here.
    // Project scope only: global differs in _targetBase() alone, and the
    // broken-link branch is the same expression for both.
    {
      name: 'pi', base: 'project', dir: '.pi/skills',
      extraGhosts: ['ghost-skill-2'],
      ok: `1 skills installed in ${resolve(tmpRoot, 'pi', '.pi/skills')}`,
      errAssert: twoGhostsEnumerated,
      audit: (d) => new PiAdapter().audit(d, 'project'),
    },
    {
      name: 'antigravity', base: 'project', dir: '.agents/skills',
      extraGhosts: ['ghost-skill-2'],
      ok: `1 skills installed in ${resolve(tmpRoot, 'antigravity', '.agents/skills')}`,
      errAssert: twoGhostsEnumerated,
      audit: (d) => new AntigravityAdapter().audit(d, 'project'),
    },
  ];

  // Which root a home-based case hangs off: hermes gets its own, so that the
  // env path and the homedir() path cannot coincide.
  const homeRootFor = (c) => (c.base === 'hermes-home' ? hermesHome : fakeHome);
  const dirFor = (c) => (c.base === 'project'
    ? resolve(tmpRoot, c.name, c.dir)
    : resolve(homeRootFor(c), c.dir));
  let savedHermesHome;
  let savedLocalAppData;

  before(() => {
    rmSync(tmpRoot, { recursive: true, force: true }); // leftover from a crashed run
    mkdirSync(fakeHome, { recursive: true });
    for (const c of cases) {
      const skillsDir = dirFor(c);
      mkdirSync(skillsDir, { recursive: true });
      symlinkSync(realSkill, resolve(skillsDir, 'good-skill'));
      symlinkSync(resolve(tmpRoot, 'no-such-target'), resolve(skillsDir, 'ghost-skill'));
      // Extra dangling links for a case that asserts the enumeration, not the count.
      for (const extra of c.extraGhosts ?? []) {
        symlinkSync(resolve(tmpRoot, 'no-such-target'), resolve(skillsDir, extra));
      }
      if (c.agentDir) {
        const agentsDir = resolve(homeRootFor(c), c.agentDir);
        mkdirSync(agentsDir, { recursive: true });
        symlinkSync(realAgent, resolve(agentsDir, 'good-agent.md'));
        symlinkSync(resolve(tmpRoot, 'no-such-agent.md'), resolve(agentsDir, 'ghost-agent.md'));
      }
    }
    // os.homedir() reads $HOME on POSIX, which is how the home-based adapters
    // are steered at the fixture. Restored in after().
    savedHome = process.env.HOME;
    process.env.HOME = fakeHome;
    // #604: on Windows, os.homedir() ignores $HOME entirely, so the hermes case
    // could never be steered by HOME alone — it leaked to the real user profile
    // and failed on any Windows-native checkout. resolveHermesHome() honors
    // HERMES_HOME on every platform, so pin it at the fixture. Clear
    // LOCALAPPDATA too, or the win32 probe escapes the fixture the other way;
    // a dev machine with a real Hermes home (e.g. one running this very
    // integration) would otherwise poison the counts.
    //
    // `hermesHome` is outside fakeHome, so this pin also DISCRIMINATES: the
    // pre-#604 wiring would look under fakeHome/.hermes, find nothing, and
    // fail the assertions below.
    savedHermesHome = process.env.HERMES_HOME;
    savedLocalAppData = process.env.LOCALAPPDATA;
    process.env.HERMES_HOME = hermesHome;
    delete process.env.LOCALAPPDATA;
  });

  after(() => {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedHermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = savedHermesHome;
    if (savedLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = savedLocalAppData;
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  for (const c of cases) {
    it(`${c.name}: reports a dangling symlink as an error`, async () => {
      const result = await c.audit(resolve(tmpRoot, c.name));
      if (c.errAssert) c.errAssert(result.errors);
      else assert.deepEqual(result.errors, [c.err]);
      assert.deepEqual(result.ok, [c.ok]);
    });
  }
});

// ── Init ─────────────────────────────────────────────────────────

describe('init', () => {
  const manifestPath = resolve(ROOT, 'agent-almanac.yml');

  after(() => {
    try { rmSync(manifestPath); } catch {}
  });

  it('creates agent-almanac.yml', () => {
    run('init');
    assert.ok(existsSync(manifestPath));
  });
});

// ── Framework-specific installs ──────────────────────────────────

describe('adapter: claude-code', () => {
  after(() => {
    if (!existsSync(resolve(ROOT, '.claude/skills/commit-changes'))) {
      try {
        execSync(`ln -s ../../skills/commit-changes .claude/skills/commit-changes`, { cwd: ROOT });
      } catch {}
    }
  });

  it('installs skill to .claude/skills/', () => {
    assert.ok(existsSync(resolve(ROOT, '.claude/skills/commit-changes')));
  });

  it('installs agent to .claude/agents (dry-run)', () => {
    const out = run('install --agent r-developer --dry-run');
    assert.match(out, /claude-code/);
    assert.match(out, /r-developer/);
  });

  it('skips team install with guidance (dry-run)', () => {
    const out = run('install --team r-package-review --dry-run');
    assert.match(out, /claude-code/);
    assert.match(out, /skipped|blueprint/i);
  });
});

describe('adapter: cursor (dry-run)', () => {
  it('targets .cursor/skills/ path', () => {
    const out = run('install commit-changes --framework cursor --dry-run');
    assert.match(out, /\.cursor\/skills/i);
  });
});

describe('adapter: copilot (dry-run)', () => {
  it('targets .github/ path', () => {
    const out = run('install commit-changes --framework copilot --dry-run');
    assert.match(out, /\.github/i);
  });
});

describe('adapter: gemini (dry-run)', () => {
  it('targets .gemini/skills/ path', () => {
    const out = run('install commit-changes --framework gemini --dry-run');
    assert.match(out, /\.gemini\/skills/i);
  });
});

describe('adapter: aider (dry-run)', () => {
  it('targets CONVENTIONS.md path', () => {
    const out = run('install commit-changes --framework aider --dry-run');
    assert.match(out, /CONVENTIONS/i);
  });
});

describe('adapter: opencode (dry-run)', () => {
  it('targets .opencode/skills/ path', () => {
    const out = run('install commit-changes --framework opencode --dry-run');
    assert.match(out, /\.opencode\/skills/i);
  });
});

describe('adapter: windsurf (dry-run)', () => {
  it('targets .windsurf path', () => {
    const out = run('install commit-changes --framework windsurf --dry-run');
    assert.match(out, /\.windsurf/i);
  });
});

describe('adapter: vibe (dry-run)', () => {
  it('targets .vibe/skills/ path', () => {
    const out = run('install commit-changes --framework vibe --dry-run');
    assert.match(out, /\.vibe\/skills/i);
  });
});

// ── Campfire ────────────────────────────────────────────────────

describe('campfire', () => {
  const stateDir = resolve(ROOT, '.agent-almanac');

  after(() => {
    try { rmSync(stateDir, { recursive: true }); } catch {}
  });

  it('campfire --all lists all 16 campfires', () => {
    const out = run('campfire --all');
    assert.match(out, /campfires/i);
    assert.match(out, /tending/);
    assert.match(out, /r-package-review/);
    assert.match(out, /opaque-team/);
  });

  it('campfire <name> shows circle detail', () => {
    const out = run('campfire tending');
    assert.match(out, /tending/);
    assert.match(out, /fire keeper/i);
    assert.match(out, /mystic/);
    assert.match(out, /practices/);
  });

  it('campfire --map shows hearth-keepers', () => {
    const out = run('campfire --map');
    assert.match(out, /security-analyst/);
    assert.match(out, /hearth-keeper/);
  });

  it('campfire --json outputs JSON', () => {
    const out = run('campfire --json');
    const data = JSON.parse(out);
    assert.equal(data.totalTeams, EXPECT.teams);
    assert.ok(Array.isArray(data.fires));
  });

  it('campfire shows welcome on first run', () => {
    // Clean state first
    try { rmSync(stateDir, { recursive: true }); } catch {}
    const out = run('campfire');
    assert.match(out, /Welcome to the campfire/);
  });

  it('campfire shows "no fires" on second run', () => {
    const out = run('campfire');
    assert.match(out, /No fires burning/);
  });
});

describe('gather', () => {
  const stateDir = resolve(ROOT, '.agent-almanac');

  after(() => {
    try { rmSync(stateDir, { recursive: true }); } catch {}
  });

  it('gather --dry-run shows arrival ceremony', () => {
    const out = run('gather tending --dry-run');
    assert.match(out, /DRY RUN/);
    assert.match(out, /Gathering the.*tending.*circle/);
    assert.match(out, /mystic/);
    assert.match(out, /fire burns/i);
  });

  it('gather --dry-run --ceremonial shows individual skills', () => {
    const out = run('gather tending --dry-run --ceremonial');
    assert.match(out, /arrives/);
    // Should list individual skills with ✦
    assert.match(out, /heal|meditate/);
  });

  it('gather --dry-run --json outputs JSON', () => {
    const out = run('gather tending --dry-run --json');
    // stdout is the document alone: the DRY RUN header goes to stderr (#984).
    // This test used to cut the document out from between the first `{` and
    // the last `}`, which passed with the header on stdout.
    const data = JSON.parse(out);
    assert.equal(data.team, 'tending');
    assert.ok(data.agents.includes('mystic'));
  });

  it('gather --only selects partial team', () => {
    const out = run('gather tending --dry-run --only mystic,gardener');
    assert.match(out, /mystic/);
    assert.match(out, /gardener/);
  });

  it('gather rejects unknown team', () => {
    assert.throws(() => run('gather nonexistent-team'), /Unknown campfire/);
  });
});

describe('scatter', () => {
  it('scatter rejects ungathered team with suggestion', () => {
    let caught;
    assert.throws(() => run('scatter tending'), (err) => {
      caught = err;
      return /not burning/.test(err.stderr);
    });
    assert.match(caught.stderr, /gather/, 'error should suggest gather command');
  });
});

describe('tend', () => {
  it('tend with no fires shows message', () => {
    const out = run('tend');
    assert.match(out, /No fires to tend/);
  });

  it('tend --dry-run does not update lastWarmed', () => {
    // Gather first to have a fire
    run('gather tending --quiet');
    const stateFile = resolve(ROOT, '.agent-almanac/state.json');

    // Backdate lastWarmed so we can detect if it changes
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    state.fires.tending.lastWarmed = '2020-01-01T00:00:00.000Z';
    writeFileSync(stateFile, JSON.stringify(state, null, 2));

    run('tend --dry-run');
    const stateAfter = JSON.parse(readFileSync(stateFile, 'utf8'));
    assert.equal(stateAfter.fires.tending.lastWarmed, '2020-01-01T00:00:00.000Z', 'lastWarmed should not change with --dry-run');

    // Clean up
    try { rmSync(resolve(ROOT, '.agent-almanac'), { recursive: true }); } catch {}
  });

  it('tend (without --dry-run) does update lastWarmed', () => {
    // Gather first
    run('gather tending --quiet');
    const stateFile = resolve(ROOT, '.agent-almanac/state.json');

    // Backdate lastWarmed to ensure it changes
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    state.fires.tending.lastWarmed = '2020-01-01T00:00:00.000Z';
    writeFileSync(stateFile, JSON.stringify(state, null, 2));

    run('tend');
    const stateAfter = JSON.parse(readFileSync(stateFile, 'utf8'));
    assert.notEqual(stateAfter.fires.tending.lastWarmed, '2020-01-01T00:00:00.000Z', 'lastWarmed should update');

    // Clean up
    try { rmSync(resolve(ROOT, '.agent-almanac'), { recursive: true }); } catch {}
  });
});

// ── --json keeps stdout one JSON document (#984) ───────────────────
//
// `gather --json`, `scatter --json` and `tend --json` print one JSON document
// on stdout, and every other line goes to stderr: the installer's warnings (a
// type an adapter does not support, a --scope it ignores) and the DRY RUN
// header. At the base commit each case below printed such a line on stdout
// ahead of the document, or instead of it, so JSON.parse(stdout) threw.
// Each warning is asserted once, as a whole line, on stderr, so a fix that
// dropped one would go red as well.
//
// The root is clone-shaped, not an npm package, so nothing here meets the
// #606 refusal. HOME is redirected, so -g writes under the fixture.
describe('--json keeps stdout one JSON document (#984)', () => {
  const cliEntry = resolve(ROOT, 'cli/index.js');
  const DRY_RUN = '  DRY RUN — no changes will be made';
  const unsupported = (type, framework, id) => `  WARN: ${type}s not supported by ${framework}. Skipping ${id}.`;
  let tmpRoot;
  let cloneRoot;
  let env;

  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');

  function spawnCli(args, cwd) {
    const res = spawnSync(process.execPath, [cliEntry, ...args, '--source', cloneRoot],
      { cwd, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
    return { status: res.status, stdout: stripAnsi(res.stdout), stderr: stripAnsi(res.stderr) };
  }

  /** A fresh project with one framework marker: a directory (trailing /) or a file. */
  function project(name, marker) {
    const dir = resolve(tmpRoot, name);
    mkdirSync(dir, { recursive: true });
    if (marker.endsWith('/')) mkdirSync(resolve(dir, marker), { recursive: true });
    else writeFileSync(resolve(dir, marker), '');
    return dir;
  }

  /** Exit 0, stdout parses as one document, and each of `stderrLines` is on stderr once. */
  function assertOneDocument({ status, stdout, stderr }, stderrLines) {
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    let doc;
    assert.doesNotThrow(() => { doc = JSON.parse(stdout); }, `stdout is not one JSON document:\n${stdout}`);
    const lines = stderr.split('\n');
    for (const line of stderrLines) {
      assert.equal(lines.filter((l) => l === line).length, 1, `not on stderr exactly once: ${line}\n${stderr}`);
    }
    return doc;
  }

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-984-')));
    const fakeHome = resolve(tmpRoot, 'home');
    mkdirSync(fakeHome, { recursive: true });
    cloneRoot = resolve(tmpRoot, 'clone/agent-almanac');
    mkdirSync(resolve(cloneRoot, 'skills/commit-changes'), { recursive: true });
    mkdirSync(resolve(cloneRoot, 'agents'), { recursive: true });
    mkdirSync(resolve(cloneRoot, 'teams'), { recursive: true });
    copyFileSync(resolve(ROOT, 'skills/commit-changes/SKILL.md'), resolve(cloneRoot, 'skills/commit-changes/SKILL.md'));
    writeFileSync(resolve(cloneRoot, 'skills/_registry.yml'), [
      'total_skills: 1', 'domains:', '  git:', '    description: fixture', '    skills:',
      '      - id: commit-changes', '        path: commit-changes/SKILL.md', '',
    ].join('\n'));
    // An agent and a team, so the skills-only adapters have both to warn about.
    writeFileSync(resolve(cloneRoot, 'agents/_registry.yml'), [
      'total_agents: 1', 'agents:', '  - id: fixture-agent', '    path: agents/fixture-agent.md',
      '    skills:', '      - commit-changes', '',
    ].join('\n'));
    writeFileSync(resolve(cloneRoot, 'agents/fixture-agent.md'), '---\nname: fixture-agent\n---\n');
    writeFileSync(resolve(cloneRoot, 'teams/_registry.yml'), [
      'total_teams: 1', 'teams:', '  - id: fixture-team', '    path: teams/fixture-team.md',
      '    lead: fixture-agent', '    members:', '      - fixture-agent', '',
    ].join('\n'));
    writeFileSync(resolve(cloneRoot, 'teams/fixture-team.md'), '---\nname: fixture-team\n---\n');
    env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, HERMES_HOME: resolve(fakeHome, '.hermes') };
    delete env.LOCALAPPDATA;
    delete env.PI_CODING_AGENT_DIR;
  });

  after(() => {
    rmTree(tmpRoot);
  });

  // The four project shapes #984 measured. Codex takes agents (into
  // AGENTS.md), so it warns about the team only.
  for (const [framework, marker, types] of [
    ['Cursor', '.cursor/', ['agent', 'team']],
    ['Gemini CLI', '.gemini/', ['agent', 'team']],
    ['Windsurf', '.windsurf/', ['agent', 'team']],
    ['OpenAI Codex', 'AGENTS.md', ['team']],
  ]) {
    it(`gather --json, where ${framework} is detected, prints the installer's warnings on stderr`, () => {
      const dir = project(`gather-${marker.replace(/\W/g, '')}`, marker);
      const ids = { agent: 'fixture-agent', team: 'fixture-team' };
      const doc = assertOneDocument(spawnCli(['gather', 'fixture-team', '--json'], dir),
        types.map((type) => unsupported(type, framework, ids[type])));
      assert.equal(doc.team, 'fixture-team');
    });
  }

  it('gather --json --dry-run prints the DRY RUN header on stderr', () => {
    const dir = project('gather-dry-run', '.claude/');
    assertOneDocument(spawnCli(['gather', 'fixture-team', '--json', '--dry-run'], dir), [DRY_RUN]);
  });

  /** Light the fixture team's fire without --json, so a scatter test does not depend on gather's fix. */
  function gatherQuietly(dir, ...flags) {
    const gathered = spawnCli(['gather', 'fixture-team', '--quiet', ...flags], dir);
    assert.equal(gathered.status, 0, `setup gather: exit ${gathered.status}\n${gathered.stdout}\n${gathered.stderr}`);
  }

  it('scatter --json --dry-run prints the DRY RUN header on stderr', () => {
    const dir = project('scatter-dry-run', '.claude/');
    gatherQuietly(dir);
    assertOneDocument(spawnCli(['scatter', 'fixture-team', '--json', '--dry-run', '-y'], dir), [DRY_RUN]);
  });

  // Cursor is project-only, so an explicit -g is ignored for it (#607's warning).
  it('gather --json -g prints the ignored-scope warning on stderr', () => {
    const dir = project('scope-global-gather', '.cursor/');
    assertOneDocument(spawnCli(['gather', 'fixture-team', '--json', '-g'], dir), [
      '  WARN: Cursor is project-only; --scope global ignored (installing to project).',
      unsupported('agent', 'Cursor', 'fixture-agent'),
      unsupported('team', 'Cursor', 'fixture-team'),
    ]);
  });

  it('scatter --json -g prints the ignored-scope warning on stderr', () => {
    const dir = project('scope-global-scatter', '.cursor/');
    gatherQuietly(dir, '-g');
    assertOneDocument(spawnCli(['scatter', 'fixture-team', '--json', '-y', '-g'], dir), [
      '  WARN: Cursor is project-only; --scope global ignored (uninstalling from project).',
    ]);
  });

  // No adapter declares `workspace`, so every adapter in play takes the
  // warning's other branch, the one that names each type's scopes.
  it('gather --json --scope workspace prints the per-type scope warnings on stderr', () => {
    const dir = project('scope-workspace', '.claude/');
    assertOneDocument(spawnCli(['gather', 'fixture-team', '--json', '--scope', 'workspace'], dir), [
      '  WARN: Universal (.agents/): skills support project, global; --scope workspace ignored for skills.',
      '  WARN: Claude Code: skills support project, global; agents support project, global; teams support project, global; ' +
        '--scope workspace ignored for skills and agents and teams.',
    ]);
  });

  it('tend --json with no fire burning prints a document with no fires', () => {
    const dir = project('tend-empty', '.claude/');
    assert.deepEqual(assertOneDocument(spawnCli(['tend', '--json'], dir), []), { fires: [] });
  });

  it('without --json, the warnings and the DRY RUN header stay on stdout', () => {
    // The control: only --json moves them (#984's third criterion). The #607
    // tests read the scope warnings through console.log.
    const dir = project('plain-quiet', '.cursor/');
    const { status, stdout, stderr } = spawnCli(['gather', 'fixture-team', '--quiet', '--dry-run'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const lines = stdout.split('\n');
    for (const line of [DRY_RUN, unsupported('agent', 'Cursor', 'fixture-agent'), unsupported('team', 'Cursor', 'fixture-team')]) {
      assert.equal(lines.filter((l) => l === line).length, 1, `not on stdout exactly once: ${line}\n${stdout}`);
    }
    assert.deepEqual(stderr.split('\n').filter((l) => l.includes('WARN:') || l === DRY_RUN), [], stderr);
  });

  it('without --json, scatter keeps the ignored-scope warning and the DRY RUN header on stdout', () => {
    // The control above runs gather only; scatter has its own two call sites (review round 1, P-1).
    const dir = project('plain-scatter', '.cursor/');
    gatherQuietly(dir, '-g');
    const { status, stdout, stderr } = spawnCli(['scatter', 'fixture-team', '--quiet', '--dry-run', '-y', '-g'], dir);
    assert.equal(status, 0, `exit ${status}\n${stdout}\n${stderr}`);
    const lines = stdout.split('\n');
    for (const line of [DRY_RUN, '  WARN: Cursor is project-only; --scope global ignored (uninstalling from project).']) {
      assert.equal(lines.filter((l) => l === line).length, 1, `not on stdout exactly once: ${line}\n${stdout}`);
    }
    assert.deepEqual(stderr.split('\n').filter((l) => l.includes('WARN:') || l === DRY_RUN), [], stderr);
  });
});

// ── The default skills reach every fire (#994 §2) ──────────────────
//
// agents/_registry.yml lists its default skills as `{ skill: <id>, … }`, and
// every agent inherits them. gather and scatter read `.id`, which gave
// undefined once 347dbe1de renamed the key (closing #209), so they never
// linked or removed meditate and heal. The two team counts added the registry
// entries themselves to a set of skill ids, from the day each was written.
// The fixture's agents do not list the defaults, except one, which lists
// meditate: on that shape the counts were over by one, and on the others they
// were right by accident.
describe('the default skills reach every fire (#994)', () => {
  const cliEntry = resolve(ROOT, 'cli/index.js');
  let tmpRoot;
  let cloneRoot;
  let env;

  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');

  function spawnCli(args, cwd) {
    const res = spawnSync(process.execPath, [cliEntry, ...args, '--source', cloneRoot],
      { cwd, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
    return { status: res.status, stdout: stripAnsi(res.stdout), stderr: stripAnsi(res.stderr) };
  }

  /** Run the CLI and require exit 0. */
  function cliOk(args, cwd) {
    const result = spawnCli(args, cwd);
    assert.equal(result.status, 0, `${args.join(' ')}: exit ${result.status}\n${result.stdout}\n${result.stderr}`);
    return result;
  }

  /** A fresh project that Claude Code is detected in. */
  function project(name) {
    const dir = resolve(tmpRoot, name);
    mkdirSync(resolve(dir, '.claude'), { recursive: true });
    return dir;
  }

  /** The skill ids linked into a project's .claude/skills/, sorted. */
  function linkedSkills(dir) {
    const skillsDir = resolve(dir, '.claude/skills');
    return existsSync(skillsDir) ? readdirSync(skillsDir).sort() : [];
  }

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-994-')));
    const fakeHome = resolve(tmpRoot, 'home');
    mkdirSync(fakeHome, { recursive: true });
    cloneRoot = resolve(tmpRoot, 'clone/agent-almanac');
    for (const id of ['alpha', 'beta', 'gamma', 'meditate', 'heal']) {
      mkdirSync(resolve(cloneRoot, 'skills', id), { recursive: true });
      writeFileSync(resolve(cloneRoot, 'skills', id, 'SKILL.md'), `---\nname: ${id}\n---\n`);
    }
    mkdirSync(resolve(cloneRoot, 'agents'), { recursive: true });
    mkdirSync(resolve(cloneRoot, 'teams'), { recursive: true });
    writeFileSync(resolve(cloneRoot, 'skills/_registry.yml'), [
      'total_skills: 5', 'domains:',
      '  fixture:', '    description: fixture', '    skills:',
      '      - id: alpha', '        path: alpha/SKILL.md',
      '      - id: beta', '        path: beta/SKILL.md',
      '      - id: gamma', '        path: gamma/SKILL.md',
      '  esoteric:', '    description: fixture', '    skills:',
      '      - id: meditate', '        path: meditate/SKILL.md',
      '      - id: heal', '        path: heal/SKILL.md', '',
    ].join('\n'));
    // The shape of the shipped registry's default_skills block.
    // agent-shares-alpha is team-pair's second keeper, not its lead, and lists
    // team-one's own skill (review round 1, B1 and B2).
    writeFileSync(resolve(cloneRoot, 'agents/_registry.yml'), [
      'total_agents: 4',
      'default_skills:',
      '  - skill: meditate', '    domain: esoteric', '    description: fixture',
      '  - skill: heal', '    domain: esoteric', '    description: fixture',
      'agents:',
      '  - id: agent-one', '    path: agents/agent-one.md', '    skills:', '      - alpha',
      '  - id: agent-two', '    path: agents/agent-two.md', '    skills:', '      - beta',
      '  - id: agent-lists-meditate', '    path: agents/agent-lists-meditate.md', '    skills:', '      - gamma', '      - meditate',
      '  - id: agent-shares-alpha', '    path: agents/agent-shares-alpha.md', '    skills:', '      - alpha', '',
    ].join('\n'));
    for (const id of ['agent-one', 'agent-two', 'agent-lists-meditate', 'agent-shares-alpha']) {
      writeFileSync(resolve(cloneRoot, 'agents', `${id}.md`), `---\nname: ${id}\n---\n`);
    }
    writeFileSync(resolve(cloneRoot, 'teams/_registry.yml'), [
      'total_teams: 4', 'teams:',
      '  - id: team-one', '    path: teams/team-one.md', '    lead: agent-one', '    members:', '      - agent-one',
      '  - id: team-two', '    path: teams/team-two.md', '    lead: agent-two', '    members:', '      - agent-two',
      '  - id: team-lists-meditate', '    path: teams/team-lists-meditate.md', '    lead: agent-lists-meditate',
      '    members:', '      - agent-lists-meditate',
      '  - id: team-pair', '    path: teams/team-pair.md', '    lead: agent-two',
      '    members:', '      - agent-two', '      - agent-shares-alpha', '',
    ].join('\n'));
    for (const id of ['team-one', 'team-two', 'team-lists-meditate', 'team-pair']) {
      writeFileSync(resolve(cloneRoot, 'teams', `${id}.md`), `---\nname: ${id}\n---\n`);
    }
    env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, HERMES_HOME: resolve(fakeHome, '.hermes') };
    delete env.LOCALAPPDATA;
    delete env.PI_CODING_AGENT_DIR;
  });

  after(() => {
    rmTree(tmpRoot);
  });

  it('defaultSkillIds() reads the shipped registry\'s default skills by their `skill` key', () => {
    assert.equal(typeof registryLib.defaultSkillIds, 'function', 'defaultSkillIds is exported from cli/lib/registry.js');
    assert.deepEqual(registryLib.defaultSkillIds(loadRegistries(ROOT)), ['meditate', 'heal']);
  });

  it('gather links the default skills with the team\'s own, and its ceremony counts the links it made', () => {
    const dir = project('gather-one');
    const { stdout } = cliOk(['gather', 'team-one', '-f', 'claude-code', '--ceremonial'], dir);
    assert.deepEqual(linkedSkills(dir), ['alpha', 'heal', 'meditate']);
    const state = JSON.parse(readFileSync(resolve(dir, '.agent-almanac/state.json'), 'utf8'));
    assert.equal(state.fires['team-one'].skillCount, 3, 'state.json records the skills gathered');
    // A one-agent team, so the ceremony's per-agent sum is the number linked.
    assert.match(stdout, /^ {2}3 practices settled\./m, stdout);
    for (const id of ['alpha', 'meditate', 'heal']) {
      assert.match(stdout, new RegExp(`✦ ${id}$`, 'm'), `the ceremony names ${id}\n${stdout}`);
    }
    assert.doesNotMatch(stdout, /undefined/, stdout);
  });

  it('gather counts and names a default skill that an agent also lists once', () => {
    // The mutant table's H1: without the dedup, agent-lists-meditate brings
    // meditate twice, and its ceremony counts 4 practices for 3 links.
    const dir = project('gather-lists-meditate');
    const { stdout } = cliOk(['gather', 'team-lists-meditate', '-f', 'claude-code', '--ceremonial'], dir);
    assert.deepEqual(linkedSkills(dir), ['gamma', 'heal', 'meditate']);
    assert.match(stdout, /^ {2}3 practices settled\./m, stdout);
    assert.equal(stdout.split('\n').filter((line) => /✦ meditate$/.test(line)).length, 1, stdout);
  });

  it('gather of a two-keeper team links each skill once, the default skills among them', () => {
    // Both keepers bring meditate and heal (review round 1, B1).
    const dir = project('gather-pair');
    cliOk(['gather', 'team-pair', '-f', 'claude-code', '--quiet'], dir);
    assert.deepEqual(linkedSkills(dir), ['alpha', 'beta', 'heal', 'meditate']);
    const state = JSON.parse(readFileSync(resolve(dir, '.agent-almanac/state.json'), 'utf8'));
    assert.equal(state.fires['team-pair'].skillCount, 4, 'state.json counts each skill once');
  });

  it('gather --only a keeper who is not the lead brings the default skills, and scatter removes them', () => {
    // A rule that gave the defaults to the lead alone passed every other test (review round 1, B1).
    const dir = project('gather-only-non-lead');
    cliOk(['gather', 'team-pair', '--only', 'agent-shares-alpha', '-f', 'claude-code', '--quiet'], dir);
    assert.deepEqual(linkedSkills(dir), ['alpha', 'heal', 'meditate']);
    const state = JSON.parse(readFileSync(resolve(dir, '.agent-almanac/state.json'), 'utf8'));
    assert.equal(state.fires['team-pair'].skillCount, 3);
    cliOk(['scatter', 'team-pair', '-f', 'claude-code', '-y', '--quiet'], dir);
    assert.deepEqual(linkedSkills(dir), []);
  });

  it('scatter removes the default skills when no other fire burns, and its ceremony names them', () => {
    const dir = project('scatter-one');
    cliOk(['gather', 'team-one', '-f', 'claude-code', '--quiet'], dir);
    assert.deepEqual(linkedSkills(dir), ['alpha', 'heal', 'meditate'], 'setup: the gather linked the defaults');
    // --ceremonial printed `✦ undefined scatters` here too (review round 1, A12).
    const { stdout } = cliOk(['scatter', 'team-one', '-f', 'claude-code', '-y', '--ceremonial'], dir);
    assert.deepEqual(linkedSkills(dir), []);
    for (const id of ['alpha', 'meditate', 'heal']) {
      assert.match(stdout, new RegExp(`✦ ${id} scatters$`, 'm'), `the ceremony names ${id}\n${stdout}`);
    }
    assert.doesNotMatch(stdout, /undefined/, stdout);
  });

  it('scatter of one fire keeps the default skills while another fire burns, and the last scatter removes them', () => {
    const dir = project('two-fires');
    cliOk(['gather', 'team-one', '-f', 'claude-code', '--quiet'], dir);
    cliOk(['gather', 'team-two', '-f', 'claude-code', '--quiet'], dir);
    assert.deepEqual(linkedSkills(dir), ['alpha', 'beta', 'heal', 'meditate'], 'setup: both gathers');
    const first = JSON.parse(cliOk(['scatter', 'team-one', '-f', 'claude-code', '-y', '--json'], dir).stdout);
    assert.deepEqual(linkedSkills(dir), ['beta', 'heal', 'meditate'], 'team-two still burns, and its agent brings the defaults');
    assert.equal(first.skillsRemoved, 1, 'only alpha was team-one\'s alone');
    assert.equal(first.skillsKept, 2, 'meditate and heal are kept for team-two');
    cliOk(['scatter', 'team-two', '-f', 'claude-code', '-y', '--quiet'], dir);
    assert.deepEqual(linkedSkills(dir), []);
  });

  it('scatter keeps an own skill that a second keeper of another burning fire brings', () => {
    // The keep check counts each other fire's keepers, all of them, and their
    // own skills as well as the defaults. Test 5's fires share no own skill,
    // so a check for the defaults alone passed it (review round 1, B2).
    const dir = project('keep-own-skill');
    cliOk(['gather', 'team-one', '-f', 'claude-code', '--quiet'], dir);
    cliOk(['gather', 'team-pair', '-f', 'claude-code', '--quiet'], dir);
    const scattered = JSON.parse(cliOk(['scatter', 'team-one', '-f', 'claude-code', '-y', '--json'], dir).stdout);
    assert.deepEqual(linkedSkills(dir), ['alpha', 'beta', 'heal', 'meditate'], 'agent-shares-alpha still brings alpha');
    assert.equal(scattered.skillsRemoved, 0);
    assert.equal(scattered.skillsKept, 3, 'alpha, meditate and heal');
  });

  it('campfire counts a default skill that an agent also lists once', () => {
    const reg = loadRegistries(cloneRoot);
    const team = reg.teams.find((t) => t.id === 'team-lists-meditate');
    assert.equal(campfire.countTeamSkills(team, reg), 3, 'gamma, meditate and heal');
    const dir = project('campfire-count');
    assert.match(cliOk(['campfire', 'team-lists-meditate'], dir).stdout, /^ {2}3 practices total$/m);
    assert.match(cliOk(['campfire', '--all'], dir).stdout, /team-lists-meditate +1 keepers, 3 practices/);
  });

  it('findSharedSkills counts the default skills that two burning fires share', () => {
    const reg = loadRegistries(cloneRoot);
    const state = { fires: { 'team-one': { agents: ['agent-one'] }, 'team-two': { agents: ['agent-two'] } } };
    assert.deepEqual([...findSharedSkills(state, reg)].sort(), ['heal', 'meditate']);
  });

  it('with two other fires burning, gather marks the default skills already burning', () => {
    // What findSharedSkills() now returns, as gather's ceremony shows it. Two
    // other fires, because gather asks before it records the new one (review
    // round 1, B7 and A13).
    const dir = project('already-burning');
    cliOk(['gather', 'team-one', '-f', 'claude-code', '--quiet'], dir);
    cliOk(['gather', 'team-two', '-f', 'claude-code', '--quiet'], dir);
    const { stdout } = cliOk(['gather', 'team-lists-meditate', '-f', 'claude-code', '--ceremonial'], dir);
    for (const id of ['meditate', 'heal']) {
      assert.match(stdout, new RegExp(`✦ ${id} \\(already burning\\)$`, 'm'), `${id} is marked\n${stdout}`);
    }
    assert.match(stdout, /✦ gamma$/m, `gamma, which no other fire brings, is not marked\n${stdout}`);
  });

  it('only cli/lib/registry.js names defaultSkills under cli/, a text tripwire against a copy of the old reads', () => {
    // A text scan, not a check of any count. At 8ff93da83 each of the four
    // consumers read the registry's entries itself, and each named
    // `defaultSkills` to do it, the TUI's count among them. Nothing drives the
    // TUI, so this is what stops such a copy coming back there. It does not
    // check the number the TUI shows: a TUI count that drops the defaults
    // without naming `defaultSkills` passes, and so does one that reaches them
    // through defaultSkillIds(), the sanctioned way. It also fails on a comment
    // that names the string (review round 1, B4).
    const sources = [];
    const walk = (dir) => {
      for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) { if (!['node_modules', 'test'].includes(entry.name)) walk(rel); } else if (entry.name.endsWith('.js')) sources.push(rel);
      }
    };
    walk('cli');
    assert.ok(sources.length > 20, `walked ${sources.length} files under cli/`);
    const readers = sources.filter((rel) => readFileSync(resolve(ROOT, rel), 'utf8').includes('defaultSkills'));
    assert.deepEqual(readers, ['cli/lib/registry.js']);
    const registrySource = readFileSync(resolve(ROOT, 'cli/lib/registry.js'), 'utf8');
    assert.equal(registrySource.split('reg.defaultSkills').length - 1, 1, 'registry.js reads reg.defaultSkills in defaultSkillIds() alone');
  });
});

// ── Version ──────────────────────────────────────────────────────

describe('meta', () => {
  it('shows the version from package.json', () => {
    // Deliberately re-reads the manifest instead of importing the same module
    // the CLI does: if the CLI's version wiring breaks, this still knows the
    // truth. The previous assertion was /\d+\.\d+\.\d+/, which `0.1.0` satisfied
    // while the published package was 1.3.0 — which is why #456 went unnoticed
    // through every release.
    const expected = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version;
    assert.equal(run('--version').trim(), expected);
  });

  it('shows help', () => {
    const out = run('--help');
    assert.match(out, /install/);
    assert.match(out, /detect/);
    assert.match(out, /audit/);
    assert.match(out, /init/);
    assert.match(out, /sync/);
    assert.match(out, /campfire/);
    assert.match(out, /gather/);
    assert.match(out, /scatter/);
    assert.match(out, /tend/);
  });

  it('campfire help includes examples', () => {
    const out = run('campfire --help');
    assert.match(out, /Examples:/);
    assert.match(out, /campfire --all/);
  });

  it('gather help includes examples', () => {
    const out = run('gather --help');
    assert.match(out, /Examples:/);
    assert.match(out, /gather tending/);
  });

  it('scatter help includes examples', () => {
    const out = run('scatter --help');
    assert.match(out, /Examples:/);
    assert.match(out, /scatter tending/);
  });

  it('tend help includes examples', () => {
    const out = run('tend --help');
    assert.match(out, /Examples:/);
    assert.match(out, /tend --dry-run/);
  });
});

// ── Pixel Renderer ──────────────────────────────────────────────────

describe('pixel-renderer', () => {
  it('renderSprite produces correct row count for even-height sprite', () => {
    const sprite = [
      ['#FF0000', '#00FF00'],
      ['#0000FF', null],
    ];
    const lines = renderSprite(sprite);
    assert.equal(lines.length, 1, '2 pixel rows → 1 terminal row');
  });

  it('renderSprite pads odd-height sprite', () => {
    const sprite = [
      ['#FF0000', '#00FF00'],
      ['#0000FF', null],
      ['#FFFF00', '#FF00FF'],
    ];
    const lines = renderSprite(sprite);
    assert.equal(lines.length, 2, '3 pixel rows → 2 terminal rows (padded to 4)');
  });

  it('renderSprite handles all-null row', () => {
    const sprite = [
      [null, null, null],
      [null, null, null],
    ];
    const lines = renderSprite(sprite);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].trim(), '');
  });

  it('renderSprite applies indent', () => {
    const sprite = [
      ['#FF0000'],
      ['#00FF00'],
    ];
    const lines = renderSprite(sprite, { indent: 5 });
    assert.ok(lines[0].startsWith('     '), 'should start with 5 spaces');
  });

  it('composite places sprite at correct offset', () => {
    const sprite = [['#FF0000']];
    const canvas = composite(3, 2, [{ sprite, x: 2, y: 1 }]);
    assert.equal(canvas[0][0], null);
    assert.equal(canvas[0][2], null);
    assert.equal(canvas[1][2], '#FF0000');
  });

  it('composite later layers overwrite earlier', () => {
    const a = [['#FF0000']];
    const b = [['#00FF00']];
    const canvas = composite(1, 1, [
      { sprite: a, x: 0, y: 0 },
      { sprite: b, x: 0, y: 0 },
    ]);
    assert.equal(canvas[0][0], '#00FF00');
  });

  it('canRenderPixelArt returns false in non-TTY test env', () => {
    assert.equal(canRenderPixelArt(), false);
  });
});

// ── Sprites ─────────────────────────────────────────────────────────

describe('sprites', () => {
  const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

  function validateSprite(sprite, name) {
    assert.ok(sprite.length > 0, `${name} should have rows`);
    assert.ok(sprite.length % 2 === 0, `${name} height should be even (got ${sprite.length})`);
    const width = sprite[0].length;
    for (let r = 0; r < sprite.length; r++) {
      assert.equal(sprite[r].length, width, `${name} row ${r} width should be ${width}`);
      for (let c = 0; c < sprite[r].length; c++) {
        const pixel = sprite[r][c];
        assert.ok(pixel === null || HEX_RE.test(pixel), `${name}[${r}][${c}] invalid: ${pixel}`);
      }
    }
  }

  it('CAMPFIRE_BURNING is valid 16x14', () => {
    validateSprite(CAMPFIRE_BURNING, 'BURNING');
    assert.equal(CAMPFIRE_BURNING[0].length, 16);
    assert.equal(CAMPFIRE_BURNING.length, 14);
  });

  it('CAMPFIRE_EMBERS is valid 16x10', () => {
    validateSprite(CAMPFIRE_EMBERS, 'EMBERS');
    assert.equal(CAMPFIRE_EMBERS[0].length, 16);
    assert.equal(CAMPFIRE_EMBERS.length, 10);
  });

  it('CAMPFIRE_COLD is valid 16x8', () => {
    validateSprite(CAMPFIRE_COLD, 'COLD');
    assert.equal(CAMPFIRE_COLD[0].length, 16);
    assert.equal(CAMPFIRE_COLD.length, 8);
  });

  it('getCampfireSprite returns correct variant', () => {
    assert.strictEqual(getCampfireSprite('burning'), CAMPFIRE_BURNING);
    assert.strictEqual(getCampfireSprite('embers'), CAMPFIRE_EMBERS);
    assert.strictEqual(getCampfireSprite('cold'), CAMPFIRE_COLD);
    assert.strictEqual(getCampfireSprite('unknown'), CAMPFIRE_COLD);
  });

  it('createAgentGlyph returns GLYPH_SIZE x GLYPH_SIZE sprite for known agent', () => {
    const glyph = createAgentGlyph('mystic');
    assert.equal(glyph.length, GLYPH_SIZE, `should be ${GLYPH_SIZE} rows`);
    assert.equal(glyph[0].length, GLYPH_SIZE, `should be ${GLYPH_SIZE} cols`);
    const filled = glyph.flat().filter(p => p !== null).length;
    assert.ok(filled > 0, 'mystic glyph should have colored pixels');
  });

  it('createAgentGlyph lead variant has amber accent', () => {
    const glyph = createAgentGlyph('r-developer', true);
    assert.equal(glyph[0][0], '#FFB347', 'top-left should be amber');
  });

  it('createAgentGlyph falls back for unknown agent', () => {
    const glyph = createAgentGlyph('unknown-agent-xyz');
    assert.equal(glyph.length, GLYPH_SIZE);
    assert.equal(glyph[0].length, GLYPH_SIZE);
  });
});

// ── Inline Image ────────────────────────────────────────────────────

describe('inline-image', () => {
  it('canInlineImage returns false in non-TTY test env', () => {
    assert.equal(canInlineImage(), false);
  });

  it('renderInlineImage with widthPx produces valid escape sequence', () => {
    const seq = renderInlineImage('iVBORw0KGgo=', { widthPx: 150 });
    assert.ok(seq.includes('1337;File=inline=1'), 'should contain iTerm2 protocol');
    assert.ok(seq.includes('width=150px'), 'should contain pixel width');
    assert.ok(seq.includes('iVBORw0KGgo='), 'should contain base64 data');
  });

  it('renderInlineImage with heightPx produces valid escape sequence', () => {
    const seq = renderInlineImage('iVBORw0KGgo=', { heightPx: 120 });
    assert.ok(seq.includes('height=120px'), 'should contain pixel height');
    assert.ok(!seq.includes('width='), 'should not contain width when only height specified');
  });

  it('renderInlineImage with no size omits dimensions', () => {
    const seq = renderInlineImage('iVBORw0KGgo=');
    assert.ok(!seq.includes('width='), 'no width');
    assert.ok(!seq.includes('height='), 'no height');
    assert.ok(seq.includes('preserveAspectRatio=1'), 'should preserve aspect ratio');
  });

  it('getAgentPng returns base64 string for known agent', () => {
    const png = getAgentPng('mystic');
    assert.ok(png, 'mystic should have PNG data');
    assert.ok(png.startsWith('iVBOR'), 'should be base64 PNG');
  });

  it('getAgentPng returns null for unknown agent', () => {
    assert.equal(getAgentPng('nonexistent-xyz'), null);
  });

  it('getCampfirePng returns base64 string for burning', () => {
    const png = getCampfirePng('burning');
    assert.ok(png, 'burning should have PNG data');
    assert.ok(png.startsWith('iVBOR'), 'should be base64 PNG');
  });

  it('getCampfirePng returns base64 string for embers and cold', () => {
    assert.ok(getCampfirePng('embers'), 'embers should have PNG data');
    assert.ok(getCampfirePng('cold'), 'cold should have PNG data');
  });

  it('getCampfirePng returns null for unknown state', () => {
    assert.equal(getCampfirePng('nonexistent-xyz'), null);
  });

  it('getCampfireFrames returns array for burning', () => {
    const frames = getCampfireFrames('burning');
    assert.ok(Array.isArray(frames), 'should be array');
    assert.ok(frames.length > 1, 'burning should have multiple frames');
    assert.ok(frames[0].startsWith('iVBOR'), 'frames should be base64 PNG');
  });

  it('getCampfireFrames returns single-element array for embers', () => {
    const frames = getCampfireFrames('embers');
    assert.ok(Array.isArray(frames), 'should be array');
    assert.equal(frames.length, 1, 'embers has one frame');
  });

  it('getTeamStrip returns base64 string for known team', () => {
    const strip = getTeamStrip('tending');
    assert.ok(strip === null || (typeof strip === 'string' && strip.startsWith('iVBOR')),
      'should be null or base64 PNG');
  });

  it('getTeamStrip returns null for unknown team', () => {
    assert.equal(getTeamStrip('nonexistent-xyz'), null);
  });
});

// ── Scene ───────────────────────────────────────────────────────────

describe('scene', () => {
  it('buildFireScene returns lines for fire-only', () => {
    // Non-TTY: canInlineImage() false → half-block: 14px / 2 = 7 rows
    const lines = buildFireScene({ state: 'burning', maxWidth: 80 });
    assert.ok(lines.length > 0, 'should return terminal lines');
    assert.equal(lines.length, 7, 'burning half-block = 7 terminal rows');
  });

  it('buildFireScene returns lines with agents', () => {
    // Non-TTY: half-block path
    const lines = buildFireScene({
      state: 'burning',
      agentIds: ['mystic', 'alchemist', 'gardener'],
      leadId: 'mystic',
      maxWidth: 250,
    });
    const expectedRows = (14 + 2 + GLYPH_SIZE) / 2;
    assert.equal(lines.length, expectedRows, `half-block: fire + gap + glyphs = ${expectedRows} rows`);
  });

  it('buildFireScene uses cold sprite for cold state', () => {
    const lines = buildFireScene({ state: 'cold', maxWidth: 80 });
    assert.equal(lines.length, 4);
  });
});

// ── Adapter scope declarations (#607) ────────────────────────────
// Most adapters install to exactly one place no matter what `--scope` asked
// for: hermes and openclaw are always global (a home directory), seven others
// are always project (a path under projectDir). They accepted the flag and
// ignored it in silence.
//
// Honouring is a property of the CELL — the (adapter, content type) pair — not
// of the adapter. `vibe` branches on scope for skills and writes agents to
// ~/.vibe/agents unconditionally. The first version of this change declared one
// array per adapter and exercised skills only, so it gave vibe a declaration
// saying the agent downgrade could not happen, and shipped it still silent.
// These tests are per cell for that reason.

describe('adapter scope declarations (#607)', () => {
  let sandbox;
  let savedEnv;

  const ITEMS = {
    skill: {
      type: 'skill', id: 'commit-changes', domain: 'git',
      sourcePath: resolve(ROOT, 'skills/commit-changes/SKILL.md'),
      sourceDir: resolve(ROOT, 'skills/commit-changes'),
    },
    agent: {
      type: 'agent', id: 'code-reviewer',
      sourcePath: resolve(ROOT, 'agents/code-reviewer.md'),
      sourceDir: resolve(ROOT, 'agents'),
      description: 'fixture', tools: ['Read'],
    },
    team: {
      type: 'team', id: 'code-review-team',
      sourcePath: resolve(ROOT, 'teams/code-review-team.md'),
      sourceDir: resolve(ROOT, 'teams'),
    },
  };

  // Cells whose dry-run install returns an EMPTY path, so the path comparison
  // below cannot see them: '' === '' would otherwise be counted as a confident
  // "one distinct path, therefore ignores scope". Listed individually and
  // asserted in both directions, so a NEW unmeasurable cell fails rather than
  // joining a silent hole.
  const UNMEASURABLE_CELLS = {
    'codex:skill':
      'codex delegates skills into its agent file and returns { path: "" } from install(), ' +
      'so there is no path to compare. Its agent cell IS measurable and covers the adapter.',
  };

  /** @returns {string} `${adapterId}:${contentType}` */
  const cellKey = (id, type) => `${id}:${type}`;

  before(() => {
    sandbox = mkdtempSync(resolve(tmpdir(), 'almanac-scope-'));
    savedEnv = {
      HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE,
      HERMES_HOME: process.env.HERMES_HOME,
      PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
    };
    process.env.HOME = sandbox;
    process.env.USERPROFILE = sandbox;
    process.env.HERMES_HOME = resolve(sandbox, '.hermes');
    // pi's global site follows $PI_CODING_AGENT_DIR, pinned into the sandbox as HERMES_HOME is,
    // so a caller's exported value cannot reach a dry run (#1007).
    process.env.PI_CODING_AGENT_DIR = resolve(sandbox, '.pi-agent');
  });

  after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(sandbox, { recursive: true, force: true });
  });

  /** Dry-run install one cell at both scopes and return the two paths. */
  async function probeCell(adapter, type) {
    const options = { dryRun: true, force: false, almanacRoot: ROOT };
    const projectDir = resolve(sandbox, 'proj');
    return {
      projectDir,
      asProject: (await adapter.install(ITEMS[type], projectDir, 'project', options)).path,
      asGlobal: (await adapter.install(ITEMS[type], projectDir, 'global', options)).path,
    };
  }

  it('every registered adapter declares its own scopes rather than inheriting the default', () => {
    // base.js defaults permissively so a third-party adapter written before the
    // field keeps working. Inheriting it HERE would mean an adapter that
    // silently ignores scope and never warns — the exact pre-#607 state.
    const inheriting = listAdapterIds().filter(
      (id) => !Object.hasOwn(getAdapter(id).constructor, 'scopes'),
    );
    assert.deepEqual(
      inheriting, [],
      `these adapters inherit base's default instead of deciding: ${inheriting.join(', ')}`,
    );
  });

  it('every declaration covers exactly the adapter\'s contentTypes — no more, no less', () => {
    // A missing key makes scopesFor() return [], which reads as "honours
    // nothing" and warns on every scope. A surplus key is a cell that does not
    // exist. Both directions, so neither hides.
    const wrong = [];
    for (const id of listAdapterIds()) {
      const { contentTypes, scopes } = getAdapter(id).constructor;
      const declared = Object.keys(scopes).sort();
      const supported = [...contentTypes].sort();
      if (JSON.stringify(declared) !== JSON.stringify(supported)) {
        wrong.push(`${id}: declares [${declared}] but supports [${supported}]`);
      }
    }
    assert.deepEqual(wrong, [], `\n${wrong.join('\n')}\n`);
  });

  it('each cell\'s declared scope count matches the number of distinct paths it installs to', async () => {
    const mismatches = [];
    const unmeasurable = [];

    for (const id of listAdapterIds()) {
      const adapter = getAdapter(id);
      for (const type of adapter.constructor.contentTypes) {
        const { asProject, asGlobal } = await probeCell(adapter, type);

        if (asProject === '' && asGlobal === '') { unmeasurable.push(cellKey(id, type)); continue; }

        // Same path for both requests => the cell ignores scope => one real
        // scope. Different paths => it honours scope => two.
        const observed = asProject === asGlobal ? 1 : 2;
        const declared = adapter.scopesFor(type).length;
        if (observed !== declared) {
          mismatches.push(
            `${cellKey(id, type)}: declares [${adapter.scopesFor(type).join(',')}] (${declared}) but ` +
            `installs to ${observed} distinct path(s)\n    project: ${asProject}\n    global : ${asGlobal}`,
          );
        }
      }
    }

    assert.deepEqual(mismatches, [], `\n${mismatches.join('\n')}\n`);
    assert.deepEqual(
      unmeasurable.sort(), Object.keys(UNMEASURABLE_CELLS).sort(),
      'the set of cells with an empty dry-run path has changed. A new one is a hole in the ' +
      'check above, not a pass — add it to UNMEASURABLE_CELLS with the reason, or give the ' +
      'adapter a real path.',
    );
  });

  it('each single-scope cell installs in the DIRECTION it declares, not merely to one place', async () => {
    // Counting distinct paths cannot tell ['global'] from ['project'] — both
    // are "one path". Without this, hermes could declare project-only and
    // cursor global-only and every structural test would still pass.
    const wrongWay = [];

    for (const id of listAdapterIds()) {
      const adapter = getAdapter(id);
      for (const type of adapter.constructor.contentTypes) {
        const declared = adapter.scopesFor(type);
        if (declared.length !== 1) continue;
        if (UNMEASURABLE_CELLS[cellKey(id, type)]) continue;

        const { asProject, projectDir } = await probeCell(adapter, type);
        const underProject = asProject.startsWith(projectDir);
        const underHome = asProject.startsWith(sandbox) && !underProject;
        const actual = underProject ? 'project' : (underHome ? 'global' : 'neither');
        if (actual !== declared[0]) {
          wrongWay.push(`${cellKey(id, type)}: declares '${declared[0]}' but installs to ${actual}: ${asProject}`);
        }
      }
    }

    assert.deepEqual(wrongWay, [], `\n${wrongWay.join('\n')}\n`);
  });

  it('those dry runs wrote nothing into the sandboxed home', () => {
    // Guards the probes above: a dry run that wrote would leave the path
    // comparison passing while the suite created files. Effective on POSIX,
    // where the HOME redirect takes. On win32 os.homedir() ignores $HOME
    // (#609), so there this assertion inspects a sandbox nothing could have
    // written to — it does not fail, it stops meaning anything.
    assert.deepEqual(
      readdirSync(sandbox).filter((entry) => entry !== 'proj'), [],
      'a dry run created something in the sandboxed home',
    );
  });

  // ── the warning itself ──────────────────────────────────────────

  const EXPLICIT = { contentTypes: ['skill'], explicit: true };

  it('warns when a global-only adapter is asked for project scope', () => {
    const lines = captureWarnings(() => warnUnsupportedScopes([getAdapter('hermes')], 'project', EXPLICIT));
    assert.equal(lines.length, 1, `expected one warning, got: ${JSON.stringify(lines)}`);
    assert.match(lines[0], /Hermes Agent is global-only/);
    assert.match(lines[0], /--scope project ignored/);
  });

  it('warns when a project-only adapter is asked for global scope', () => {
    // The mirror case, which #607 does not mention: seven adapters pin project.
    const lines = captureWarnings(
      () => warnUnsupportedScopes([getAdapter('cursor')], 'global', { contentTypes: ['skill'], explicit: true }),
    );
    assert.equal(lines.length, 1, `expected one warning, got: ${JSON.stringify(lines)}`);
    assert.match(lines[0], /Cursor is project-only/);
    assert.match(lines[0], /--scope global ignored/);
  });

  it('warns for a SPLIT adapter only about the type that is downgraded', () => {
    // The regression test for the defect the per-adapter model shipped: vibe
    // honours scope for skills and never for agents.
    const vibe = getAdapter('vibe');
    assert.deepEqual(vibe.scopesFor('skill'), ['project', 'global']);
    assert.deepEqual(vibe.scopesFor('agent'), ['global']);

    assert.deepEqual(
      captureWarnings(() => warnUnsupportedScopes([vibe], 'project', { contentTypes: ['skill'], explicit: true })),
      [], 'vibe honours project scope for skills and must not warn about them',
    );

    const both = captureWarnings(
      () => warnUnsupportedScopes([vibe], 'project', { contentTypes: ['skill', 'agent'], explicit: true }),
    );
    assert.equal(both.length, 1);
    assert.match(both[0], /agents are global-only/);
    assert.doesNotMatch(both[0], /skills are/, 'skills are honoured; naming them would be false');
  });

  it('stays silent when the adapter can honour the requested scope', () => {
    // The half that makes the warning worth having: a gate that fires on
    // everything carries no information.
    for (const [id, scope] of [['hermes', 'global'], ['cursor', 'project'],
      ['claude-code', 'project'], ['claude-code', 'global']]) {
      assert.deepEqual(
        captureWarnings(() => warnUnsupportedScopes([getAdapter(id)], scope, EXPLICIT)), [],
        `${id} honours ${scope} and must not warn`,
      );
    }
  });

  it('says nothing at all when --scope was never passed', () => {
    // `--scope` carries a default of 'project'. Warning on the defaulted value
    // would print "--scope project ignored" on every bare `almanac install` for
    // anyone with hermes installed — naming a flag they never typed.
    assert.deepEqual(
      captureWarnings(
        () => warnUnsupportedScopes([getAdapter('hermes')], 'project', { contentTypes: ['skill'], explicit: false }),
      ), [],
    );
  });

  it('warns once per adapter, not once per adapter per item', () => {
    const adapters = [getAdapter('hermes'), getAdapter('cursor'), getAdapter('claude-code')];
    const lines = captureWarnings(() => warnUnsupportedScopes(adapters, 'project', EXPLICIT));
    assert.equal(lines.length, 1, 'only hermes cannot honour project scope for skills');
  });

  it('names the supported set for --scope workspace, which no adapter declares', () => {
    // NOT unreachable — an earlier version of this comment said it was.
    // `--scope workspace` is advertised in every command's help text, so every
    // two-scope cell lands in the branch that cannot derive a destination.
    const lines = captureWarnings(
      () => warnUnsupportedScopes([getAdapter('claude-code')], 'workspace', EXPLICIT),
    );
    assert.equal(lines.length, 1);
    assert.match(lines[0], /skills support project, global/);
    assert.match(lines[0], /--scope workspace ignored/);
  });

  it('does not throw on a duck-typed adapter that predates the scopes field', () => {
    // warnUnsupportedScopes runs BEFORE auditAll's try/catch. An unguarded
    // supportsScope() call there threw out of auditAll entirely, so a
    // third-party adapter without the method would crash `almanac audit`
    // instead of being recorded as crashed — the guarantee #439 exists for.
    class LegacyAdapter {
      static displayName = 'Legacy';
      async audit() { return { framework: 'Legacy', ok: [], warnings: [], errors: [] }; }
    }
    assert.deepEqual(captureWarnings(() => warnUnsupportedScopes([new LegacyAdapter()], 'project', EXPLICIT)), []);
  });

  it('does not throw on a MALFORMED scopes declaration', () => {
    // The typeof guard catches a missing method, not a mistyped field. A bare
    // string satisfies String.prototype.includes and then dies at .join(); an
    // absent key is undefined and dies at .includes(). Both escape the guard
    // and abort the audit from outside its try/catch. scopesFor() normalises
    // anything non-array to [], so these are reported rather than fatal.
    class StringScopes extends FrameworkAdapter {
      static id = 'stringy'; static displayName = 'Stringy';
      static contentTypes = ['skill']; static scopes = 'project';
    }
    class MissingKey extends FrameworkAdapter {
      static id = 'missing'; static displayName = 'MissingKey';
      static contentTypes = ['skill']; static scopes = {};
    }
    class EmptyList extends FrameworkAdapter {
      static id = 'empty'; static displayName = 'EmptyList';
      static contentTypes = ['skill']; static scopes = { skill: [] };
    }
    for (const AdapterClass of [StringScopes, MissingKey, EmptyList]) {
      const lines = captureWarnings(() => warnUnsupportedScopes([new AdapterClass()], 'project', EXPLICIT));
      assert.equal(lines.length, 1, `${AdapterClass.id} should warn, not throw`);
      assert.match(lines[0], /does not support|support no scope|no scope/);
    }
  });

  it('effectiveScope returns the request unchanged when it can be honoured', () => {
    assert.equal(getAdapter('claude-code').effectiveScope('project', 'skill'), 'project');
    assert.equal(getAdapter('claude-code').effectiveScope('global', 'skill'), 'global');
    assert.equal(getAdapter('hermes').effectiveScope('project', 'skill'), 'global');
    assert.equal(getAdapter('vibe').effectiveScope('project', 'skill'), 'project');
    assert.equal(getAdapter('vibe').effectiveScope('project', 'agent'), 'global');
    assert.equal(getAdapter('claude-code').effectiveScope('workspace', 'skill'), null);
  });
});

// ── The warning is WIRED, not merely implemented (#607) ──────────
// The block above proves the function. This one proves the three orchestrators
// CALL it, and the two are not interchangeable: with only the block above,
// deleting all three `warnUnsupportedScopes(...)` lines from installer.js
// leaves the entire suite green — measured, not assumed. That is the
// "prove the wiring, not the component" trap this repo names in CLAUDE.md, and
// it is the same shape as #439's, in the same file.

describe('the scope warning is wired into the orchestrators (#607)', () => {
  const resolved = (items) => ({ skills: [], agents: [], teams: [], ...items });

  const skillItem = {
    type: 'skill', id: 'commit-changes', domain: 'git',
    sourcePath: resolve(ROOT, 'skills/commit-changes/SKILL.md'),
    sourceDir: resolve(ROOT, 'skills/commit-changes'),
  };
  const one = resolved({ skills: [skillItem] });
  const hermes = () => [getAdapter('hermes')];

  it('installAll warns, with the installing verb', async () => {
    const lines = await captureWarningsAsync(() => installAll(
      one, hermes(), ROOT, 'project', { dryRun: true, scopeExplicit: true },
    ));
    assert.ok(
      lines.some((l) => /Hermes Agent is global-only/.test(l) && /installing to/.test(l)),
      `installAll did not warn: ${JSON.stringify(lines)}`,
    );
  });

  it('uninstallAll warns, with the uninstalling verb', async () => {
    // "installing to" is wrong here, and was what the first version printed.
    const lines = await captureWarningsAsync(() => uninstallAll(
      one, hermes(), ROOT, 'project', { dryRun: true, scopeExplicit: true },
    ));
    assert.ok(
      lines.some((l) => /Hermes Agent is global-only/.test(l) && /uninstalling from/.test(l)),
      `uninstallAll did not warn with the right verb: ${JSON.stringify(lines)}`,
    );
  });

  it('auditAll warns, with the reading verb', async () => {
    const lines = await captureWarningsAsync(() => auditAll(hermes(), ROOT, 'project', true));
    assert.ok(
      lines.some((l) => /Hermes Agent is global-only/.test(l) && /reading/.test(l)),
      `auditAll did not warn with the right verb: ${JSON.stringify(lines)}`,
    );
  });

  it('none of the three warns when --scope was not passed', async () => {
    const lines = await captureWarningsAsync(async () => {
      await installAll(one, hermes(), ROOT, 'project', { dryRun: true, scopeExplicit: false });
      await uninstallAll(one, hermes(), ROOT, 'project', { dryRun: true, scopeExplicit: false });
      await auditAll(hermes(), ROOT, 'project', false);
    });
    assert.deepEqual(
      lines.filter((l) => /--scope/.test(l)), [],
      'a defaulted scope must not produce a warning naming a flag the user never typed',
    );
  });
});

describe('item names stay inside their install directories', () => {
  // Before this, `uninstall ../../README.md -f universal` removed the project's
  // own README.md and exited 0: an item id becomes a path segment in every
  // adapter, and resolve() followed it out of the install directory. Two layers
  // now refuse it: installAll/uninstallAll check every id before anything is
  // touched (cli/lib/item-id.js), and childPath() in cli/adapters/base.js refuses
  // a path that leaves its base directory even when an adapter is called
  // directly. Each layer has its own test below, so a mutant of either one is
  // caught even while the other still holds.
  const cliEntry = resolve(ROOT, 'cli/index.js');
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  const SENTINEL = 'sentinel: must survive\n';
  let tmpRoot;
  let env;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-item-id-')));
    const fakeHome = resolve(tmpRoot, 'home');
    mkdirSync(fakeHome, { recursive: true });
    env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, HERMES_HOME: resolve(fakeHome, '.hermes'), NO_COLOR: '1' };
    delete env.PI_CODING_AGENT_DIR;
  });

  after(() => rmTree(tmpRoot));

  function spawnCli(args, cwd) {
    const res = spawnSync(process.execPath, [cliEntry, ...args], { cwd, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
    return { status: res.status, stdout: stripAnsi(res.stdout), stderr: stripAnsi(res.stderr) };
  }

  /** A project with an (empty) universal skills directory and a sentinel file at its root. */
  function project(name) {
    const dir = resolve(tmpRoot, name);
    mkdirSync(resolve(dir, '.agents/skills'), { recursive: true });
    writeFileSync(resolve(dir, 'README.md'), SENTINEL);
    return dir;
  }

  it('uninstall refuses a name that is not a plain id, and the file it would have reached survives', () => {
    const dir = project('uninstall-cli');
    const r = spawnCli(['uninstall', '../../README.md', '-f', 'universal', '--source', ROOT], dir);
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /not plain ids/, 'the refusal must say why');
    assert.equal(readFileSync(resolve(dir, 'README.md'), 'utf8'), SENTINEL);
  });

  it('install refuses a name that is not a plain id and creates nothing', () => {
    const dir = project('install-cli');
    const r = spawnCli(['install', '../escape', '-f', 'universal', '--source', ROOT], dir);
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /not plain ids/);
    assert.deepEqual(readdirSync(resolve(dir, '.agents/skills')), []);
    // Mirrors the registry-id test's arm. On this route the base made no link
    // (Unknown item), so here it is a pin, not red-first evidence.
    assert.deepEqual(readdirSync(resolve(dir, '.agents')), ['skills']);
  });

  it('a registry id that is not a plain id is refused before anything is linked', () => {
    // The id climbs out of skills/: at the base commit this made a link at
    // .agents/escape, outside .agents/skills, and printed "1 installed".
    const source = resolve(tmpRoot, 'source-with-escaping-id');
    mkdirSync(resolve(source, 'skills'), { recursive: true });
    mkdirSync(resolve(source, 'escape'), { recursive: true });
    writeFileSync(resolve(source, 'escape/SKILL.md'), '---\nname: escape\n---\n');
    writeFileSync(resolve(source, 'skills/_registry.yml'), [
      'total_skills: 1',
      'domains:',
      '  fixture:',
      '    description: fixture',
      '    skills:',
      '      - id: ../escape',
      '        path: ../escape/SKILL.md',
      '',
    ].join('\n'));
    const dir = project('install-registry');
    const r = spawnCli(['install', '-d', 'fixture', '-f', 'universal', '--source', source], dir);
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /"\.\.\/escape"/, 'the refusal must name the offending id');
    assert.deepEqual(readdirSync(resolve(dir, '.agents')), ['skills']);
    assert.deepEqual(readdirSync(resolve(dir, '.agents/skills')), []);
  });

  it('the adapter layer refuses on its own, without installAll', async () => {
    const dir = project('adapter-direct');
    const adapter = new UniversalAdapter();
    await assert.rejects(
      adapter.uninstall({ type: 'skill', id: '../../README.md' }, dir, 'project', {}),
      /Refusing a path outside/,
    );
    assert.equal(readFileSync(resolve(dir, 'README.md'), 'utf8'), SENTINEL);
    await assert.rejects(
      adapter.install({ type: 'skill', id: '../escape', sourceDir: resolve(ROOT, 'skills/commit-changes') },
        dir, 'project', { almanacRoot: ROOT }),
      /Refusing a path outside/,
    );
    // readdirSync, not existsSync: an escaped link the old code made dangles,
    // and existsSync follows a link, so it would report a dangling one as absent.
    assert.deepEqual(readdirSync(resolve(dir, '.agents')), ['skills']);
  });

  it('childPath accepts one name and refuses every other shape', () => {
    assert.equal(typeof adapterBase.childPath, 'function', 'childPath is exported from cli/adapters/base.js');
    const base = resolve(tmpRoot, 'base');
    assert.equal(adapterBase.childPath(base, 'commit-changes'), resolve(base, 'commit-changes'));
    assert.equal(adapterBase.childPath(base, 'fixture-agent.md'), resolve(base, 'fixture-agent.md'));
    for (const name of ['..', '.', '', '../x', 'a/b', '/abs', 'x/']) {
      assert.throws(() => adapterBase.childPath(base, name), /Refusing a path outside/, `must refuse ${JSON.stringify(name)}`);
    }
  });

  it('every id and domain in the shipped registries is a plain id', () => {
    // A census pin: the rule refuses anything else, so a registry entry that
    // broke it would make the CLI refuse to install or remove that item.
    assert.equal(typeof itemId.isPlainItemId, 'function', 'isPlainItemId is exported from cli/lib/item-id.js');
    const reg = loadRegistries(ROOT);
    const ids = [
      ...reg.skills.map((s) => s.id), ...reg.domains, ...reg.agents.map((a) => a.id), ...reg.teams.map((t) => t.id),
      ...reg.agents.flatMap((a) => a.skills || []), ...reg.teams.flatMap((t) => [...(t.members || []), t.lead].filter(Boolean)),
      ...reg.defaultSkills.map((d) => d.skill),
    ];
    assert.ok(ids.length > 500, `census read ${ids.length} ids`);
    assert.deepEqual(ids.filter((id) => !itemId.isPlainItemId(id)), []);
  });

  it('a registry domain that is not a plain id is refused before anything is linked', () => {
    // Universal ignores the domain, so only layer 1 can refuse this run.
    const source = resolve(tmpRoot, 'source-with-dotdot-domain');
    mkdirSync(resolve(source, 'skills/x'), { recursive: true });
    writeFileSync(resolve(source, 'skills/x/SKILL.md'), '---\nname: x\n---\n');
    writeFileSync(resolve(source, 'skills/_registry.yml'), [
      'total_skills: 1',
      'domains:',
      '  "..":',
      '    description: fixture',
      '    skills:',
      '      - id: x',
      '        path: x/SKILL.md',
      '',
    ].join('\n'));
    const dir = project('install-registry-domain');
    const r = spawnCli(['install', 'x', '-f', 'universal', '--source', source], dir);
    assert.equal(r.status, 1, `expected exit 1, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /domain "\.\." of "x"/, 'the refusal must name the offending domain');
    assert.deepEqual(readdirSync(resolve(dir, '.agents/skills')), []);
  });

  it('the hermes adapter refuses a domain that is not a plain id on its own, without installAll', async () => {
    // Both hermes sites are exercised: install builds <home>/skills/<domain> as a
    // directory (hermes.js, install) and uninstall builds <home>/skills/<domain>/<id>.
    // force: true means a mutant that let the path through would unlink the sentinel.
    const hermesHome = resolve(tmpRoot, 'hermes-domain');
    mkdirSync(resolve(hermesHome, 'skills'), { recursive: true });
    writeFileSync(resolve(hermesHome, 'x'), SENTINEL);
    const saved = process.env.HERMES_HOME;
    process.env.HERMES_HOME = hermesHome;
    try {
      const adapter = new HermesAdapter();
      const item = { type: 'skill', id: 'x', domain: '..', sourceDir: resolve(ROOT, 'skills/commit-changes') };
      await assert.rejects(adapter.uninstall(item, tmpRoot, 'global', {}), /Refusing a path outside/);
      await assert.rejects(adapter.install(item, tmpRoot, 'global', { force: true, almanacRoot: ROOT }), /Refusing a path outside/);
      assert.equal(readFileSync(resolve(hermesHome, 'x'), 'utf8'), SENTINEL);
    } finally {
      if (saved === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = saved;
    }
  });

  it('sync leaves a directory entry whose name is not a plain id alone', () => {
    const dir = project('sync');
    writeFileSync(resolve(dir, 'agent-almanac.yml'), 'skills:\n  - commit-changes\n');
    writeFileSync(resolve(dir, '.agents/skills/My_Notes.md'), SENTINEL);
    const r = spawnCli(['sync', '-f', 'universal', '--source', ROOT], dir);
    assert.equal(r.status, 0, `expected exit 0, got ${r.status}\n${r.stdout}\n${r.stderr}`);
    assert.equal(readFileSync(resolve(dir, '.agents/skills/My_Notes.md'), 'utf8'), SENTINEL);
  });
});

// ── Link sites (S3-B2) ───────────────────────────────────────────
//
// Eleven adapters make a link into the content root, at fourteen sites in three
// shapes: eleven skill directories, the opencode and hermes agent files, and
// claude-code's whole agents directory. cursor and copilot link too, whatever
// their declared `strategy` says. The blocks below drive every site in-process,
// each test in a throwaway tree of its own, so a change to one site's link
// writer or remover goes red in that site's row and nowhere else. In-process
// rather than spawned: the property is about the adapters, not about argument
// parsing, and #670 measured the per-spawn budget as nearly used up.

/** Content for the two items a link can point at. */
const LINK_FIXTURE = {
  skill: '---\nname: commit-changes\n---\nfixture skill\n',
  agent: '---\nname: code-reviewer\n---\nfixture agent\n',
};

/** What a user wrote into a path an adapter also uses. Every test that plants it asserts it survives. */
const USER_CONTENT = 'my own file: must survive\n';

/** The `details` most sites put on an install result; claude-code's agents directory has its own. */
const LINK_DETAILS = {
  dryRunInstall: 'dry-run',
  created: undefined,
  exists: 'already exists',
};

/**
 * The uninstall result for each state, for the ten sites that share one shape.
 * At b3275420a a dry run over an absent item reported "removed" at these ten:
 * it returned before looking. It reports what the real run does since the
 * ownership guard, which a dry run has to apply too (S3-B2 P2a).
 */
const UNINSTALL_SHAPE = {
  dryPresent: (path) => ({ action: 'removed', path, details: 'dry-run' }),
  removed: (path) => ({ action: 'removed', path }),
  absent: (path) => ({ action: 'skipped', path, details: 'not installed' }),
  dryAbsent: (path) => ({ action: 'skipped', path, details: 'not installed' }),
};

/**
 * Every link site, with the scopes its adapter declares for the content type.
 * `relTarget` is the link text a project-scope install writes, spelled out
 * rather than computed with relative(), so a change in how an adapter builds it
 * cannot be mirrored by the test. A global install links by absolute path.
 */
const LINK_SITES = [
  {
    site: 'universal skill', adapter: () => new UniversalAdapter(), type: 'skill', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? sb.home : sb.proj, '.agents/skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    site: 'claude-code skill', adapter: () => new ClaudeCodeAdapter(), type: 'skill', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? sb.home : sb.proj, '.claude/skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    site: 'claude-code agents directory', adapter: () => new ClaudeCodeAdapter(), type: 'agent', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? sb.home : sb.proj, '.claude/agents'),
    relTarget: '../../src/agents',
    absTarget: (sb) => resolve(sb.src, 'agents'),
    details: {
      dryRunInstall: 'dry-run: agents directory symlink',
      created: 'agents directory symlink',
      exists: 'agents symlink already exists',
    },
  },
  {
    site: 'opencode skill', adapter: () => new OpenCodeAdapter(), type: 'skill', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? resolve(sb.home, '.config/opencode') : resolve(sb.proj, '.opencode'), 'skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    site: 'opencode agent file', adapter: () => new OpenCodeAdapter(), type: 'agent', scopes: ['project', 'global'],
    // The dry run reports this path too. At b3275420a it reported <agents>/<id>,
    // without the .md: the agent install ran the skill-shaped steps first (P2e).
    path: (sb, scope) => resolve(scope === 'global' ? resolve(sb.home, '.config/opencode') : resolve(sb.proj, '.opencode'), 'agents/code-reviewer.md'),
    relTarget: '../../../src/agents/code-reviewer.md',
  },
  {
    site: 'openclaw skill', adapter: () => new OpenClawAdapter(), type: 'skill', scopes: ['global'],
    path: (sb) => resolve(sb.home, '.openclaw/workspace/commit-changes'),
  },
  {
    site: 'hermes skill', adapter: () => new HermesAdapter(), type: 'skill', scopes: ['global'],
    path: (sb) => resolve(sb.hermes, 'skills/git/commit-changes'),
  },
  {
    site: 'hermes agent file', adapter: () => new HermesAdapter(), type: 'agent', scopes: ['global'],
    path: (sb) => resolve(sb.hermes, 'agents/code-reviewer.md'),
  },
  {
    site: 'vibe skill', adapter: () => new VibeAdapter(), type: 'skill', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? sb.home : sb.proj, '.vibe/skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    site: 'gemini skill', adapter: () => new GeminiAdapter(), type: 'skill', scopes: ['project'],
    path: (sb) => resolve(sb.proj, '.gemini/skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    // The global site follows $PI_CODING_AGENT_DIR, which inLinkSandbox points
    // outside the sandbox's home, so a resolver that ignored it would miss (#1006).
    site: 'pi skill', adapter: () => new PiAdapter(), type: 'skill', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? resolve(sb.piAgent, 'skills') : resolve(sb.proj, '.pi/skills'), 'commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    site: 'antigravity skill', adapter: () => new AntigravityAdapter(), type: 'skill', scopes: ['project', 'global'],
    path: (sb, scope) => resolve(scope === 'global' ? resolve(sb.home, '.gemini/config/skills') : resolve(sb.proj, '.agents/skills'), 'commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
  },
  {
    // cursor reports the paths it removed, joined, without details, and an
    // empty path when it removed nothing.
    site: 'cursor skill', adapter: () => new CursorAdapter(), type: 'skill', scopes: ['project'],
    path: (sb) => resolve(sb.proj, '.cursor/skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
    uninstallShape: {
      dryPresent: (path) => ({ action: 'removed', path }),
      absent: () => ({ action: 'skipped', path: '', details: 'not installed' }),
      dryAbsent: () => ({ action: 'skipped', path: '', details: 'not installed' }),
    },
  },
  {
    site: 'copilot skill', adapter: () => new CopilotAdapter(), type: 'skill', scopes: ['project'],
    path: (sb) => resolve(sb.proj, '.github/skills/commit-changes'),
    relTarget: '../../../src/skills/commit-changes',
    uninstallShape: {
      absent: () => ({ action: 'skipped', path: '', details: 'not installed' }),
      dryAbsent: () => ({ action: 'skipped', path: '', details: 'not installed' }),
    },
  },
];

/** The registry item a site installs. */
function linkItem(site, sb) {
  return site.type === 'skill'
    ? {
      type: 'skill', id: 'commit-changes', domain: 'git',
      sourceDir: resolve(sb.src, 'skills/commit-changes'),
      sourcePath: resolve(sb.src, 'skills/commit-changes/SKILL.md'),
    }
    : { type: 'agent', id: 'code-reviewer', sourcePath: resolve(sb.src, 'agents/code-reviewer.md') };
}

/** The exact text readlinkSync must return after an install at this site and scope. */
function expectedLinkText(site, sb, scope) {
  if (scope === 'project') return site.relTarget;
  if (site.absTarget) return site.absTarget(sb);
  return resolve(sb.src, site.type === 'skill' ? 'skills/commit-changes' : 'agents/code-reviewer.md');
}

/** An install result: `details` is present only when the site reports one. */
function linkResult(action, path, details) {
  return details === undefined ? { action, path } : { action, path, details };
}

/**
 * Run fn in a fresh tree under `parent`: a content root `src`, a project
 * `proj`, a home, a Hermes home and a pi agent directory, with HOME,
 * USERPROFILE, HERMES_HOME and PI_CODING_AGENT_DIR pointed at them and
 * LOCALAPPDATA cleared until fn settles. The global sites read homedir(),
 * resolveHermesHome() and resolvePiAgentDir() at call time, so this is what
 * steers them away from the real home. `gone` is a path that never exists, the target
 * of every dangling link.
 */
async function inLinkSandbox(parent, name, fn) {
  const root = resolve(parent, name);
  const sb = {
    root,
    src: resolve(root, 'src'),
    proj: resolve(root, 'proj'),
    home: resolve(root, 'home'),
    hermes: resolve(root, 'hermes-home'),
    piAgent: resolve(root, 'pi-agent'),
    gone: resolve(root, 'gone'),
  };
  mkdirSync(resolve(sb.src, 'skills/commit-changes'), { recursive: true });
  mkdirSync(resolve(sb.src, 'agents'), { recursive: true });
  writeFileSync(resolve(sb.src, 'skills/commit-changes/SKILL.md'), LINK_FIXTURE.skill);
  writeFileSync(resolve(sb.src, 'agents/code-reviewer.md'), LINK_FIXTURE.agent);
  mkdirSync(sb.proj, { recursive: true });
  mkdirSync(sb.home, { recursive: true });
  const saved = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    HERMES_HOME: process.env.HERMES_HOME,
    PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
  };
  process.env.HOME = sb.home;
  process.env.USERPROFILE = sb.home;
  process.env.HERMES_HOME = sb.hermes;
  process.env.PI_CODING_AGENT_DIR = sb.piAgent;
  delete process.env.LOCALAPPDATA;
  try {
    return await fn(sb);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** A filesystem-safe name for a site's sandbox. */
const siteSlug = (site) => site.site.replace(/[^a-z0-9]+/g, '-');

describe('link sites: baseline pins (S3-B2 T0)', () => {
  // Characterisation, green at b3275420a: what every link site does today,
  // pinned before S3-B2 rewrites the removers and the listings. A later commit
  // that changes one of these does it on purpose and edits the pin with it.
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-link-t0-')));
  });

  after(() => rmTree(tmpRoot));

  it('the site table names every scope each adapter declares for the type', () => {
    for (const site of LINK_SITES) {
      assert.deepEqual(site.scopes, site.adapter().scopesFor(site.type), site.site);
    }
    assert.equal(LINK_SITES.length, 14);
    assert.equal(new Set(LINK_SITES.map((site) => site.adapter().constructor.id)).size, 11);
  });

  for (const site of LINK_SITES) {
    for (const scope of site.scopes) {
      it(`${site.site} (${scope}): the link text, and every install and uninstall result`, async () => {
        await inLinkSandbox(tmpRoot, `${siteSlug(site)}-${scope}`, async (sb) => {
          const adapter = site.adapter();
          const item = linkItem(site, sb);
          const opts = { almanacRoot: sb.src };
          const path = site.path(sb, scope);
          const details = { ...LINK_DETAILS, ...site.details };
          const shape = { ...UNINSTALL_SHAPE, ...site.uninstallShape };
          const linkText = expectedLinkText(site, sb, scope);

          assert.deepEqual(
            await adapter.install(item, sb.proj, scope, { ...opts, dryRun: true }),
            linkResult('created', path, details.dryRunInstall),
          );
          assert.throws(() => lstatSync(path), { code: 'ENOENT' }, 'a dry run makes nothing');

          assert.deepEqual(await adapter.install(item, sb.proj, scope, opts), linkResult('created', path, details.created));
          assert.equal(readlinkSync(path), linkText);

          assert.deepEqual(await adapter.install(item, sb.proj, scope, opts), linkResult('skipped', path, details.exists));
          assert.deepEqual(
            await adapter.install(item, sb.proj, scope, { ...opts, force: true }),
            linkResult('created', path, details.created),
          );
          assert.equal(readlinkSync(path), linkText, '--force writes the same link again');

          assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, { dryRun: true }), shape.dryPresent(path));
          assert.equal(readlinkSync(path), linkText, 'a dry run removes nothing');
          assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, {}), shape.removed(path));
          assert.throws(() => lstatSync(path), { code: 'ENOENT' }, 'uninstall removes the link');

          assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, {}), shape.absent(path));
          assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, { dryRun: true }), shape.dryAbsent(path));
        });
      });
    }
  }

  // listInstalled() and audit(), each over one link that resolves and one that
  // dangles, per content directory the adapter lists. claude-code is included
  // here, which the broken-symlink block above leaves out (#823). Its two rows
  // split the pair across scopes: the project row holds resolving skill and
  // agents links beside a dangling skill link, and pins the broken-skill push;
  // the global row holds one dangling `.claude/agents` link, and pins what that
  // produces today.
  const plant = (dir, name, target) => {
    mkdirSync(dir, { recursive: true });
    symlinkSync(target, resolve(dir, name));
  };
  const skillSource = (sb) => resolve(sb.src, 'skills/commit-changes');
  const agentSource = (sb) => resolve(sb.src, 'agents/code-reviewer.md');
  const byPath = (entries) => [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  /** The two skill links every case plants: good-skill resolves, ghost-skill dangles. */
  const plantSkills = (sb, dir) => {
    plant(dir, 'good-skill', skillSource(sb));
    plant(dir, 'ghost-skill', sb.gone);
  };
  const skillEntries = (sb, dir, extra = {}) => [
    { id: 'ghost-skill', type: 'skill', ...extra, path: resolve(dir, 'ghost-skill'), broken: true },
    { id: 'good-skill', type: 'skill', ...extra, path: resolve(dir, 'good-skill'), broken: false },
  ];

  const LIST_CASES = [
    {
      name: 'universal (project)', make: () => new UniversalAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.agents/skills');
        plantSkills(sb, dir);
        return {
          list: [
            { id: 'ghost-skill', type: 'skill', path: resolve(dir, 'ghost-skill'), isSymlink: true, target: sb.gone, broken: true },
            { id: 'good-skill', type: 'skill', path: resolve(dir, 'good-skill'), isSymlink: true, target: skillSource(sb), broken: false },
          ],
          audit: { framework: 'Universal (.agents/)', ok: ['1 skills installed'], warnings: [], errors: ['1 broken symlinks: ghost-skill'] },
        };
      },
    },
    {
      name: 'claude-code (project): skills and a resolving agents link', make: () => new ClaudeCodeAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.claude/skills');
        plantSkills(sb, dir);
        plant(resolve(sb.proj, '.claude'), 'agents', resolve(sb.src, 'agents'));
        return {
          list: [
            { id: 'agents', type: 'agent', path: resolve(sb.proj, '.claude/agents'), broken: false },
            ...skillEntries(sb, dir),
          ],
          audit: { framework: 'Claude Code', ok: ['1 skills installed', 'agents symlink valid'], warnings: [], errors: ['1 broken skill symlinks'] },
        };
      },
    },
    {
      name: 'claude-code (global): a dangling agents link', make: () => new ClaudeCodeAdapter(), scope: 'global',
      build: (sb) => {
        plant(resolve(sb.home, '.claude'), 'agents', sb.gone);
        // At b3275420a listInstalled() tested the agents link with existsSync,
        // which follows it, so a dangling one was not listed at all and audit()
        // reported `No agents symlink` (warning), not a broken link. By lstat
        // since #993 §2, which makes the broken-agents push reachable (#823).
        return {
          list: [{ id: 'agents', type: 'agent', path: resolve(sb.home, '.claude/agents'), broken: true }],
          audit: { framework: 'Claude Code', ok: [], warnings: [], errors: ['agents symlink is broken'] },
        };
      },
    },
    {
      name: 'opencode (project): skills and agent files', make: () => new OpenCodeAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.opencode/skills');
        const agents = resolve(sb.proj, '.opencode/agents');
        plantSkills(sb, dir);
        plant(agents, 'good-agent.md', agentSource(sb));
        plant(agents, 'ghost-agent.md', sb.gone);
        return {
          list: [
            { id: 'ghost-agent', type: 'agent', path: resolve(agents, 'ghost-agent.md'), broken: true },
            { id: 'good-agent', type: 'agent', path: resolve(agents, 'good-agent.md'), broken: false },
            ...skillEntries(sb, dir),
          ],
          audit: { framework: 'OpenCode', ok: ['2 items installed'], warnings: [], errors: ['2 broken links'] },
        };
      },
    },
    {
      name: 'openclaw (global)', make: () => new OpenClawAdapter(), scope: 'global',
      build: (sb) => {
        const dir = resolve(sb.home, '.openclaw/workspace');
        plantSkills(sb, dir);
        return {
          list: skillEntries(sb, dir),
          audit: { framework: 'OpenClaw/NemoClaw', ok: ['1 skills in workspace'], warnings: [], errors: ['1 broken skill symlinks'] },
        };
      },
    },
    {
      name: 'hermes (global): skills and agent files', make: () => new HermesAdapter(), scope: 'global',
      build: (sb) => {
        const dir = resolve(sb.hermes, 'skills/git');
        const agents = resolve(sb.hermes, 'agents');
        plantSkills(sb, dir);
        plant(agents, 'good-agent.md', agentSource(sb));
        plant(agents, 'ghost-agent.md', sb.gone);
        return {
          list: [
            { id: 'ghost-agent', type: 'agent', path: resolve(agents, 'ghost-agent.md'), broken: true },
            { id: 'good-agent', type: 'agent', path: resolve(agents, 'good-agent.md'), broken: false },
            ...skillEntries(sb, dir, { domain: 'git' }),
          ],
          audit: { framework: 'Hermes Agent', ok: ['2 items installed'], warnings: [], errors: ['2 broken links'] },
        };
      },
    },
    {
      name: 'vibe (project)', make: () => new VibeAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.vibe/skills');
        plantSkills(sb, dir);
        return {
          list: skillEntries(sb, dir),
          audit: { framework: 'Mistral Vibe', ok: ['1 items installed'], warnings: [], errors: ['1 broken skill symlinks'] },
        };
      },
    },
    {
      name: 'gemini (project)', make: () => new GeminiAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.gemini/skills');
        plantSkills(sb, dir);
        return {
          list: skillEntries(sb, dir),
          audit: { framework: 'Gemini CLI', ok: ['1 skills installed'], warnings: [], errors: ['1 broken skill symlinks'] },
        };
      },
    },
    {
      name: 'cursor (project)', make: () => new CursorAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.cursor/skills');
        plantSkills(sb, dir);
        return {
          list: [
            { id: 'ghost-skill', type: 'skill', path: resolve(dir, 'ghost-skill'), format: 'skills', broken: true },
            { id: 'good-skill', type: 'skill', path: resolve(dir, 'good-skill'), format: 'skills', broken: false },
          ],
          audit: { framework: 'Cursor', ok: ['1 items installed'], warnings: [], errors: ['1 broken skill symlinks'] },
        };
      },
    },
    {
      name: 'copilot (project)', make: () => new CopilotAdapter(), scope: 'project',
      build: (sb) => {
        const dir = resolve(sb.proj, '.github/skills');
        plantSkills(sb, dir);
        return {
          list: skillEntries(sb, dir),
          audit: { framework: 'GitHub Copilot', ok: ['1 skills installed'], warnings: [], errors: ['1 broken skill symlinks'] },
        };
      },
    },
  ];

  for (const c of LIST_CASES) {
    it(`${c.name}: listInstalled() and audit()`, async () => {
      await inLinkSandbox(tmpRoot, `list-${c.name.replace(/[^a-z0-9]+/g, '-')}`, async (sb) => {
        const expected = c.build(sb);
        const adapter = c.make();
        assert.deepEqual(byPath(await adapter.listInstalled(sb.proj, c.scope)), byPath(expected.list));
        assert.deepEqual(await adapter.audit(sb.proj, c.scope), expected.audit);
      });
    });
  }
});

describe('opencode installs an agent only at <agents>/<id>.md (S3-B2 P2e)', () => {
  // At b3275420a opencode's install ran its skill-shaped steps for an agent too,
  // at <agents>/<id> with no extension, before writing the agent's link at
  // <agents>/<id>.md. So --force unlinked a user's own file at <agents>/<id>,
  // and a directory there made the agent install report "skipped" without
  // writing the link (S3-B2 design review, E4 and E4b).
  const site = LINK_SITES.find((s) => s.site === 'opencode agent file');
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-p2e-')));
  });

  after(() => rmTree(tmpRoot));

  it('install --force leaves a user\'s file at <agents>/<id> alone and links <id>.md', async () => {
    await inLinkSandbox(tmpRoot, 'file', async (sb) => {
      const agents = resolve(sb.proj, '.opencode/agents');
      mkdirSync(agents, { recursive: true });
      writeFileSync(resolve(agents, 'code-reviewer'), USER_CONTENT);
      const result = await new OpenCodeAdapter().install(
        linkItem(site, sb), sb.proj, 'project', { almanacRoot: sb.src, force: true },
      );
      assert.equal(readFileSync(resolve(agents, 'code-reviewer'), 'utf8'), USER_CONTENT);
      assert.deepEqual(result, { action: 'created', path: resolve(agents, 'code-reviewer.md') });
      assert.equal(readlinkSync(resolve(agents, 'code-reviewer.md')), site.relTarget);
    });
  });

  it('a directory at <agents>/<id> does not stop the agent install', async () => {
    await inLinkSandbox(tmpRoot, 'dir', async (sb) => {
      const agents = resolve(sb.proj, '.opencode/agents');
      mkdirSync(resolve(agents, 'code-reviewer'), { recursive: true });
      writeFileSync(resolve(agents, 'code-reviewer/notes.md'), USER_CONTENT);
      const result = await new OpenCodeAdapter().install(
        linkItem(site, sb), sb.proj, 'project', { almanacRoot: sb.src },
      );
      assert.deepEqual(result, { action: 'created', path: resolve(agents, 'code-reviewer.md') });
      assert.equal(readlinkSync(resolve(agents, 'code-reviewer.md')), site.relTarget);
      assert.equal(readFileSync(resolve(agents, 'code-reviewer/notes.md'), 'utf8'), USER_CONTENT);
    });
  });
});

describe('a dangling link at a link site is seen, removed and replaced (#993 §2, S3-B2 P5)', () => {
  // At b3275420a every link site tested its path with existsSync, which follows
  // a link, so a link whose target is gone (after `npm uninstall`, or an
  // `npm update` that dropped the item) counted as absent. uninstall reported
  // it "not installed" and left it; install, with or without --force, skipped
  // the unlink and then failed with EEXIST when symlinkSync met the link. One
  // site per adapter scope is enough here: the scope only moves the directory.
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-dangling-')));
  });

  after(() => rmTree(tmpRoot));

  /** A link at the site's path whose target never existed. */
  const plantDangling = (sb, path) => {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(sb.gone, path);
  };

  for (const site of LINK_SITES) {
    const scope = site.scopes[0];

    it(`${site.site} (${scope}): uninstall removes a dangling link`, async () => {
      await inLinkSandbox(tmpRoot, `uninstall-${siteSlug(site)}`, async (sb) => {
        const path = site.path(sb, scope);
        plantDangling(sb, path);
        const shape = { ...UNINSTALL_SHAPE, ...site.uninstallShape };
        assert.deepEqual(await site.adapter().uninstall(linkItem(site, sb), sb.proj, scope, {}), shape.removed(path));
        assert.throws(() => lstatSync(path), { code: 'ENOENT' }, 'the dangling link is gone');
      });
    });

    it(`${site.site} (${scope}): install --force replaces a dangling link`, async () => {
      await inLinkSandbox(tmpRoot, `force-${siteSlug(site)}`, async (sb) => {
        const path = site.path(sb, scope);
        plantDangling(sb, path);
        const details = { ...LINK_DETAILS, ...site.details };
        assert.deepEqual(
          await site.adapter().install(linkItem(site, sb), sb.proj, scope, { almanacRoot: sb.src, force: true }),
          linkResult('created', path, details.created),
        );
        assert.equal(readlinkSync(path), expectedLinkText(site, sb, scope));
      });
    });

    it(`${site.site} (${scope}): install without --force reports a dangling link as already there and keeps it`, async () => {
      await inLinkSandbox(tmpRoot, `keep-${siteSlug(site)}`, async (sb) => {
        const path = site.path(sb, scope);
        plantDangling(sb, path);
        const details = { ...LINK_DETAILS, ...site.details };
        assert.deepEqual(
          await site.adapter().install(linkItem(site, sb), sb.proj, scope, { almanacRoot: sb.src }),
          linkResult('skipped', path, details.exists),
        );
        assert.equal(readlinkSync(path), sb.gone, 'without --force the link is left as it was');
      });
    });
  }
});

describe('a user\'s own file or directory at a link site is kept (S3-B2 P2a, P2d)', () => {
  // Before copy mode the CLI made only links at these paths. At b3275420a uninstall unlinked
  // whatever regular file it found there, and install --force unlinked it and
  // wrote a link in its place (P2a, P2d). A directory survived only because
  // unlinkSync cannot remove one: uninstall and install --force both reported
  // it failed (EISDIR, EEXIST). Now a file or directory the CLI did not make is
  // kept and reported "skipped" with a note saying why; the note is pinned whole.
  const KEPT_NOTE = 'not installed by agent-almanac; left in place';
  const cliEntry = resolve(ROOT, 'cli/index.js');
  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-user-entry-')));
  });

  after(() => rmTree(tmpRoot));

  /** A user's regular file at the site's path. */
  const plantUserFile = (path) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, USER_CONTENT);
  };
  const kept = (path) => ({ action: 'skipped', path, reason: 'foreign', note: KEPT_NOTE });

  for (const site of LINK_SITES) {
    const scope = site.scopes[0];

    it(`${site.site} (${scope}): uninstall keeps a user's own file, and its dry run says so`, async () => {
      await inLinkSandbox(tmpRoot, `uninstall-${siteSlug(site)}`, async (sb) => {
        const path = site.path(sb, scope);
        plantUserFile(path);
        const adapter = site.adapter();
        const item = linkItem(site, sb);
        assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, {}), kept(path));
        assert.equal(readFileSync(path, 'utf8'), USER_CONTENT);
        assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, { dryRun: true }), kept(path));
        assert.equal(readFileSync(path, 'utf8'), USER_CONTENT);
      });
    });

    it(`${site.site} (${scope}): install --force keeps a user's own file`, async () => {
      await inLinkSandbox(tmpRoot, `force-${siteSlug(site)}`, async (sb) => {
        const path = site.path(sb, scope);
        plantUserFile(path);
        assert.deepEqual(
          await site.adapter().install(linkItem(site, sb), sb.proj, scope, { almanacRoot: sb.src, force: true }),
          kept(path),
        );
        assert.equal(lstatSync(path).isSymbolicLink(), false, 'no link was written over it');
        assert.equal(readFileSync(path, 'utf8'), USER_CONTENT);
      });
    });
  }

  it('a user\'s own .claude/agents directory is kept by uninstall and by install --force', async () => {
    // The realistic case: a project's own agents directory at the path where
    // claude-code links the almanac's. It survived before only because
    // unlinkSync cannot remove a directory.
    const site = LINK_SITES.find((s) => s.site === 'claude-code agents directory');
    await inLinkSandbox(tmpRoot, 'claude-agents-dir', async (sb) => {
      const path = site.path(sb, 'project');
      mkdirSync(path, { recursive: true });
      writeFileSync(resolve(path, 'my-agent.md'), USER_CONTENT);
      const adapter = site.adapter();
      const item = linkItem(site, sb);
      assert.deepEqual(await adapter.uninstall(item, sb.proj, 'project', {}), kept(path));
      assert.deepEqual(await adapter.install(item, sb.proj, 'project', { almanacRoot: sb.src, force: true }), kept(path));
      assert.deepEqual(readdirSync(path), ['my-agent.md']);
      assert.equal(readFileSync(resolve(path, 'my-agent.md'), 'utf8'), USER_CONTENT);
    });
  });

  it('cursor\'s uninstall keeps a user\'s own .mdc rule beside a kept skill entry, and names both (#998)', async () => {
    // cursor's uninstall looks at two paths: .cursor/skills/<id> and
    // .cursor/rules/<id>.mdc. No CLI command writes the .mdc, so a file there
    // is the user's own; until #998 the uninstall deleted it. A kept entry at
    // the first path does not stop the second from being looked at.
    const site = LINK_SITES.find((s) => s.site === 'cursor skill');
    await inLinkSandbox(tmpRoot, 'cursor-rule', async (sb) => {
      const path = site.path(sb, 'project');
      const rule = resolve(sb.proj, '.cursor/rules/commit-changes.mdc');
      plantUserFile(path);
      mkdirSync(dirname(rule), { recursive: true });
      writeFileSync(rule, 'my own rule\n');
      assert.deepEqual(
        await site.adapter().uninstall(linkItem(site, sb), sb.proj, 'project', {}),
        { action: 'skipped', path: `${path}, ${rule}`, reason: 'foreign', note: `kept ${path}: ${KEPT_NOTE}; kept ${rule}: ${KEPT_NOTE}` },
      );
      assert.equal(readFileSync(path, 'utf8'), USER_CONTENT);
      assert.equal(readFileSync(rule, 'utf8'), 'my own rule\n');
    });
  });

  it('cursor\'s uninstall removes a skill link and names the user\'s own .mdc rule it kept beside it (#1067 round 1, SF-4)', async () => {
    const site = LINK_SITES.find((s) => s.site === 'cursor skill');
    await inLinkSandbox(tmpRoot, 'cursor-rule-mixed', async (sb) => {
      const path = site.path(sb, 'project');
      const rule = resolve(sb.proj, '.cursor/rules/commit-changes.mdc');
      mkdirSync(dirname(path), { recursive: true });
      symlinkSync(resolve(sb.src, 'skills/commit-changes'), path);
      mkdirSync(dirname(rule), { recursive: true });
      writeFileSync(rule, 'my own rule\n');
      assert.deepEqual(
        await site.adapter().uninstall(linkItem(site, sb), sb.proj, 'project', {}),
        { action: 'removed', path, note: `kept ${rule}: ${KEPT_NOTE}` },
      );
      assert.throws(() => lstatSync(path), { code: 'ENOENT' });
      assert.equal(readFileSync(rule, 'utf8'), 'my own rule\n');
    });
  });

  it('cursor\'s uninstall keeps a user\'s own .mdc rule alone, and names it (#998)', async () => {
    const site = LINK_SITES.find((s) => s.site === 'cursor skill');
    await inLinkSandbox(tmpRoot, 'cursor-rule-alone', async (sb) => {
      const rule = resolve(sb.proj, '.cursor/rules/commit-changes.mdc');
      mkdirSync(dirname(rule), { recursive: true });
      writeFileSync(rule, 'my own rule\n');
      assert.deepEqual(
        await site.adapter().uninstall(linkItem(site, sb), sb.proj, 'project', {}),
        { action: 'skipped', path: rule, reason: 'foreign', note: KEPT_NOTE },
      );
      assert.equal(readFileSync(rule, 'utf8'), 'my own rule\n');
    });
  });

  it('cursor\'s uninstall removes a dangling link at .cursor/rules/<id>.mdc instead of skipping it with an empty path (#998)', async () => {
    const site = LINK_SITES.find((s) => s.site === 'cursor skill');
    await inLinkSandbox(tmpRoot, 'cursor-rule-link', async (sb) => {
      const rule = resolve(sb.proj, '.cursor/rules/commit-changes.mdc');
      mkdirSync(dirname(rule), { recursive: true });
      symlinkSync(resolve(sb.proj, 'gone/SKILL.md'), rule);
      assert.deepEqual(
        await site.adapter().uninstall(linkItem(site, sb), sb.proj, 'project', {}),
        { action: 'removed', path: rule },
      );
      assert.throws(() => lstatSync(rule), { code: 'ENOENT' });
    });
  });

  it('cursor lists a .mdc rule only when it is a link to a SKILL.md, and flags a dangling one (#998; #1067 round 1, SF-2)', async () => {
    await inLinkSandbox(tmpRoot, 'cursor-rule-list', async (sb) => {
      const rulesDir = resolve(sb.proj, '.cursor/rules');
      mkdirSync(rulesDir, { recursive: true });
      writeFileSync(resolve(rulesDir, 'my-own-rule.mdc'), 'my own rule\n');
      // The user's own rules linked from a dotfiles repository, live and dangling: theirs, not listed.
      const dotfiles = resolve(sb.proj, 'dotfiles');
      mkdirSync(dotfiles, { recursive: true });
      writeFileSync(resolve(dotfiles, 'my-live-rule.mdc'), 'my live rule\n');
      symlinkSync(resolve(dotfiles, 'my-live-rule.mdc'), resolve(rulesDir, 'my-live-rule.mdc'));
      symlinkSync(resolve(dotfiles, 'my-gone-rule.mdc'), resolve(rulesDir, 'my-gone-rule.mdc'));
      symlinkSync(resolve(sb.proj, 'gone/SKILL.md'), resolve(rulesDir, 'commit-changes.mdc'));
      assert.deepEqual(await new CursorAdapter().listInstalled(sb.proj), [
        { id: 'commit-changes', type: 'skill', path: resolve(rulesDir, 'commit-changes.mdc'), format: 'mdc', broken: true },
      ]);
    });
  });

  it('the CLI prints the kept entry with its note, for uninstall and install --force', () => {
    const root = resolve(tmpRoot, 'cli');
    const home = resolve(root, 'home');
    const proj = resolve(root, 'proj');
    const userFile = resolve(proj, '.opencode/agents/code-reviewer.md');
    mkdirSync(home, { recursive: true });
    plantUserFile(userFile);
    const env = { ...process.env, HOME: home, USERPROFILE: home, HERMES_HOME: resolve(home, '.hermes'), NO_COLOR: '1' };
    delete env.LOCALAPPDATA;
    delete env.PI_CODING_AGENT_DIR;
    const spawnCli = (args) => {
      const res = spawnSync(process.execPath, [cliEntry, ...args, '-f', 'opencode', '--source', ROOT],
        { cwd: proj, env, encoding: 'utf8', timeout: 10000 });
      assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
      return { status: res.status, stdout: stripAnsi(res.stdout), stderr: stripAnsi(res.stderr) };
    };
    const line = `  = code-reviewer [opencode] ${userFile}  ${KEPT_NOTE}`;

    const removed = spawnCli(['uninstall', 'code-reviewer']);
    assert.equal(removed.status, 0, `${removed.stdout}\n${removed.stderr}`);
    assert.equal(readFileSync(userFile, 'utf8'), USER_CONTENT);
    assert.ok(removed.stdout.split('\n').includes(line), `missing the whole line ${JSON.stringify(line)} in:\n${removed.stdout}`);
    assert.ok(removed.stdout.split('\n').includes('  1 skipped'), removed.stdout);

    const forced = spawnCli(['install', '-a', 'code-reviewer', '--force']);
    assert.equal(forced.status, 0, `${forced.stdout}\n${forced.stderr}`);
    assert.equal(readFileSync(userFile, 'utf8'), USER_CONTENT);
    assert.ok(forced.stdout.split('\n').includes(line), `missing the whole line ${JSON.stringify(line)} in:\n${forced.stdout}`);
  });
});

describe('sync keeps a user\'s own entry in .agents/skills (S3-B2 P6)', () => {
  // sync removes every entry in .agents/skills that the manifest does not name,
  // through uninstallAll and universal's uninstall. At b3275420a that unlinked
  // a user's regular file there (design review E2). #996 made sync skip names
  // that are not plain ids, so the fixture is kebab-named: `NOTES.md` would be
  // kept at the base already. The ownership guard (S3-B2 P2a) is what keeps
  // this one; this pins it through the command, where the measured loss was.
  const cliEntry = resolve(ROOT, 'cli/index.js');
  // eslint-disable-next-line no-control-regex
  const stripAnsi = (text) => (text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-sync-p6-')));
  });

  after(() => rmTree(tmpRoot));

  it('a user\'s regular file named like an item survives sync, reported with its note', () => {
    const home = resolve(tmpRoot, 'home');
    const proj = resolve(tmpRoot, 'proj');
    const userFile = resolve(proj, '.agents/skills/my-notes');
    mkdirSync(home, { recursive: true });
    mkdirSync(dirname(userFile), { recursive: true });
    writeFileSync(userFile, USER_CONTENT);
    writeFileSync(resolve(proj, 'agent-almanac.yml'), 'skills:\n  - commit-changes\n');
    const env = { ...process.env, HOME: home, USERPROFILE: home, HERMES_HOME: resolve(home, '.hermes'), NO_COLOR: '1' };
    delete env.LOCALAPPDATA;
    delete env.PI_CODING_AGENT_DIR;

    const res = spawnSync(process.execPath, [cliEntry, 'sync', '-f', 'universal', '--source', ROOT],
      { cwd: proj, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(res.error, undefined, `spawn failed: ${res.error}`);
    const stdout = stripAnsi(res.stdout);
    assert.equal(res.status, 0, `${stdout}\n${stripAnsi(res.stderr)}`);
    assert.equal(readFileSync(userFile, 'utf8'), USER_CONTENT);
    const line = `  = my-notes [universal] ${userFile}  not installed by agent-almanac; left in place`;
    assert.ok(stdout.split('\n').includes(line), `missing the whole line ${JSON.stringify(line)} in:\n${stdout}`);
    assert.equal(lstatSync(resolve(proj, '.agents/skills/commit-changes')).isSymbolicLink(), true, 'the manifest\'s item is linked');
  });
});

describe('claude-code\'s team uninstall never removes a real <base>/teams (S3-B2 F2)', () => {
  // install never writes <base>/teams: at -g that is ~/.claude/teams, where
  // Claude Code's TeamCreate keeps its runtime state. uninstall of a team, and
  // so every `scatter`, reaches this branch all the same. At b3275420a it
  // unlinked whatever was there: a real directory survived only because
  // unlinkSync cannot remove one (EISDIR, reported failed), and a real file
  // was deleted. An older CLI did link this path, and audit still calls such a
  // link stale, so a link is removed; anything else is reported not installed
  // and left alone, without the kept-entry note, because nearly every machine
  // with Claude Code has a real one.
  const team = { type: 'team', id: 'fixture-team' };
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-teams-f2-')));
  });

  after(() => rmTree(tmpRoot));

  const notInstalled = (path) => ({ action: 'skipped', path, details: 'not installed' });

  it('a real ~/.claude/teams directory and everything in it survive uninstall and its dry run', async () => {
    await inLinkSandbox(tmpRoot, 'dir', async (sb) => {
      const teams = resolve(sb.home, '.claude/teams');
      mkdirSync(resolve(teams, 'live-team'), { recursive: true });
      writeFileSync(resolve(teams, 'live-team/config.json'), USER_CONTENT);
      const adapter = new ClaudeCodeAdapter();
      assert.deepEqual(await adapter.uninstall(team, sb.proj, 'global', {}), notInstalled(teams));
      assert.deepEqual(await adapter.uninstall(team, sb.proj, 'global', { dryRun: true }), notInstalled(teams));
      assert.deepEqual(readdirSync(teams), ['live-team']);
      assert.equal(readFileSync(resolve(teams, 'live-team/config.json'), 'utf8'), USER_CONTENT);
    });
  });

  it('a real file at ~/.claude/teams survives uninstall', async () => {
    await inLinkSandbox(tmpRoot, 'file', async (sb) => {
      const teams = resolve(sb.home, '.claude/teams');
      mkdirSync(dirname(teams), { recursive: true });
      writeFileSync(teams, USER_CONTENT);
      assert.deepEqual(await new ClaudeCodeAdapter().uninstall(team, sb.proj, 'global', {}), notInstalled(teams));
      assert.equal(readFileSync(teams, 'utf8'), USER_CONTENT);
    });
  });

  it('a stale link at ~/.claude/teams is removed, its target left alone', async () => {
    // Control: the one thing this branch removes, as it did at b3275420a.
    await inLinkSandbox(tmpRoot, 'link', async (sb) => {
      const teams = resolve(sb.home, '.claude/teams');
      const target = resolve(sb.root, 'old-teams');
      mkdirSync(target, { recursive: true });
      writeFileSync(resolve(target, 'kept.md'), USER_CONTENT);
      mkdirSync(dirname(teams), { recursive: true });
      symlinkSync(target, teams);
      const adapter = new ClaudeCodeAdapter();
      assert.deepEqual(await adapter.uninstall(team, sb.proj, 'global', { dryRun: true }),
        { action: 'removed', path: teams, details: 'dry-run' });
      assert.equal(lstatSync(teams).isSymbolicLink(), true, 'a dry run removes nothing');
      assert.deepEqual(await adapter.uninstall(team, sb.proj, 'global', {}), { action: 'removed', path: teams });
      assert.throws(() => lstatSync(teams), { code: 'ENOENT' });
      assert.equal(readFileSync(resolve(target, 'kept.md'), 'utf8'), USER_CONTENT);
    });
  });

  it('a dangling link at ~/.claude/teams is removed too', async () => {
    await inLinkSandbox(tmpRoot, 'dangling', async (sb) => {
      const teams = resolve(sb.home, '.claude/teams');
      mkdirSync(dirname(teams), { recursive: true });
      symlinkSync(sb.gone, teams);
      assert.deepEqual(await new ClaudeCodeAdapter().uninstall(team, sb.proj, 'global', {}), { action: 'removed', path: teams });
      assert.throws(() => lstatSync(teams), { code: 'ENOENT' });
    });
  });
});

// ── Copy placement (#606 part 2) ─────────────────────────────────
//
// `--from-package copy` puts a copy at a link site instead of a link. The
// copy carries a marker recording the package and a sha256 per file, and the
// marker is what lets uninstall tell the CLI's own copy from a user's
// directory: once a remover can delete directories, it is the only thing that
// can. These drive cli/lib/placement.js in-process, each test in a throwaway
// tree (inLinkSandbox). Every note and marker is pinned whole.

/** The package a test copy records. */
const COPY_FROM = { name: 'agent-almanac', version: '9.9.9' };

/**
 * `skip` for a row that makes a step fail with a mode bit: false where mode
 * bits refuse it, otherwise the reason it cannot.
 */
const NO_MODE_BITS = process.platform === 'win32'
  ? 'mode bits do not refuse a rename, a delete or a read on Windows'
  : process.getuid?.() === 0
    ? 'root ignores mode bits, so the row would pass for the wrong reason'
    : false;
const EXAMPLES_TEXT = 'nested reference file\n';
const sha256Of = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
const MARKER_NAME = '.agent-almanac-copy.json';

/** placeCopy of the sandbox's skill into `base`. */
function copySkill(sb, base, extra = {}) {
  return placement.placeCopy({
    base, name: 'commit-changes', source: resolve(sb.src, 'skills/commit-changes'), almanacRoot: sb.src,
    copyFrom: COPY_FROM, item: { type: 'skill', id: 'commit-changes' }, ...extra,
  });
}

/** placeCopy of the sandbox's agent file into `base`. */
function copyAgentFile(sb, base, extra = {}) {
  return placement.placeCopy({
    base, name: 'code-reviewer.md', source: resolve(sb.src, 'agents/code-reviewer.md'), almanacRoot: sb.src,
    copyFrom: COPY_FROM, item: { type: 'agent', id: 'code-reviewer' }, ...extra,
  });
}

const editedNote = (purpose) =>
  `edited since it was copied (modified: SKILL.md; added: notes.md); kept, delete it by hand to ${purpose} it`;

/** Edit a copied skill the way the edited-copy rows expect: one file changed, one added. */
function editCopy(entry) {
  writeFileSync(resolve(entry, 'SKILL.md'), `${LINK_FIXTURE.skill}my own addition\n`);
  writeFileSync(resolve(entry, 'notes.md'), USER_CONTENT);
}

describe('copy placement: placeCopy (#606 part 2)', () => {
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-place-')));
  });

  after(() => rmTree(tmpRoot));

  it('copies a directory: real entries, the same bytes, a marker recording every file, no staging left', async () => {
    await inLinkSandbox(tmpRoot, 'dir', async (sb) => {
      const src = resolve(sb.src, 'skills/commit-changes');
      mkdirSync(resolve(src, 'references'));
      writeFileSync(resolve(src, 'references/EXAMPLES.md'), EXAMPLES_TEXT);
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');

      assert.deepEqual(copySkill(sb, base), { action: 'created', path: entry, details: 'copy' });
      assert.equal(lstatSync(entry).isDirectory(), true);
      assert.equal(lstatSync(resolve(entry, 'SKILL.md')).isFile(), true);
      assert.equal(readFileSync(resolve(entry, 'SKILL.md'), 'utf8'), LINK_FIXTURE.skill);
      assert.equal(readFileSync(resolve(entry, 'references/EXAMPLES.md'), 'utf8'), EXAMPLES_TEXT);

      const raw = readFileSync(resolve(entry, MARKER_NAME), 'utf8');
      const { copiedAt } = JSON.parse(raw);
      assert.match(copiedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      const expected = {
        agentAlmanacCopy: 1,
        entry: 'commit-changes',
        type: 'skill',
        id: 'commit-changes',
        package: { name: 'agent-almanac', version: '9.9.9' },
        source: 'skills/commit-changes',
        copiedAt,
        files: { 'SKILL.md': sha256Of(LINK_FIXTURE.skill), 'references/EXAMPLES.md': sha256Of(EXAMPLES_TEXT) },
      };
      // Byte for byte: key order, sorted files, two-space indent, trailing newline (D8).
      assert.equal(raw, `${JSON.stringify(expected, null, 2)}\n`);
      assert.equal(raw.includes(sb.root), false, 'the marker carries no absolute path');
      assert.deepEqual(readdirSync(base), ['commit-changes'], 'no staging directory is left beside it');
    });
  });

  it('copies a file, with its marker in a hidden sidecar beside it', async () => {
    await inLinkSandbox(tmpRoot, 'file', async (sb) => {
      const base = resolve(sb.proj, '.opencode/agents');
      const entry = resolve(base, 'code-reviewer.md');
      assert.deepEqual(copyAgentFile(sb, base), { action: 'created', path: entry, details: 'copy' });
      assert.equal(lstatSync(entry).isFile(), true);
      assert.equal(readFileSync(entry, 'utf8'), LINK_FIXTURE.agent);
      const marker = JSON.parse(readFileSync(resolve(base, `.code-reviewer.md${MARKER_NAME}`), 'utf8'));
      assert.deepEqual(
        { entry: marker.entry, type: marker.type, id: marker.id, source: marker.source, files: marker.files },
        { entry: 'code-reviewer.md', type: 'agent', id: 'code-reviewer', source: 'agents/code-reviewer.md', files: { 'code-reviewer.md': sha256Of(LINK_FIXTURE.agent) } },
      );
      assert.deepEqual(readdirSync(base).sort(), [`.code-reviewer.md${MARKER_NAME}`, 'code-reviewer.md']);
    });
  });

  it('refuses a symlink in the source, met after a file it already copied, and leaves nothing behind', async () => {
    // fs.cpSync's `dereference` leaves a link into the source on Node 24 and
    // 25 (S3-B2 design § 2.3): in copy mode, a link into node_modules.
    await inLinkSandbox(tmpRoot, 'symlink', async (sb) => {
      symlinkSync('SKILL.md', resolve(sb.src, 'skills/commit-changes/z-link.md'));
      const base = resolve(sb.proj, '.agents/skills');
      assert.throws(() => copySkill(sb, base), {
        message: 'copy refused: z-link.md is a symlink (copy mode copies regular files only)',
      });
      assert.deepEqual(readdirSync(base), [], 'neither a copy nor its staging directory is left');
    });
  });

  it('shipped content holds no symlink, so that refusal cannot reach a shipped item', () => {
    const listing = execSync('git ls-files -s -- skills agents teams guides',
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const entries = listing.split('\n').filter(Boolean);
    // Control: the listing is the corpus, not an empty answer from a wrong cwd.
    assert.ok(entries.some((line) => line.endsWith('\tskills/commit-changes/SKILL.md')), `${entries.length} entries`);
    assert.ok(entries.some((line) => line.endsWith('\tagents/_registry.yml')), `${entries.length} entries`);
    assert.deepEqual(entries.filter((line) => line.startsWith('120000 ')), []);
  });

  it('refuses a source outside the content root, which a registry entry\'s path can name', async () => {
    await inLinkSandbox(tmpRoot, 'outside', async (sb) => {
      const base = resolve(sb.proj, '.opencode/agents');
      const outsideFile = resolve(sb.root, 'elsewhere.md');
      writeFileSync(outsideFile, USER_CONTENT);
      assert.throws(() => placement.placeCopy({
        base, name: 'code-reviewer.md', source: outsideFile, almanacRoot: sb.src,
        copyFrom: COPY_FROM, item: { type: 'agent', id: 'code-reviewer' },
      }), { message: `copy refused: ${outsideFile} is outside the content root ${sb.src}` });
      assert.equal(existsSync(base), false);
    });
  });

  it('without --force keeps what is there and says what it is', async () => {
    await inLinkSandbox(tmpRoot, 'no-force', async (sb) => {
      const skillSrc = resolve(sb.src, 'skills/commit-changes');

      const linkBase = resolve(sb.proj, 'link');
      mkdirSync(linkBase);
      symlinkSync(skillSrc, resolve(linkBase, 'commit-changes'));
      assert.deepEqual(copySkill(sb, linkBase), {
        action: 'skipped', path: resolve(linkBase, 'commit-changes'), reason: 'link-kept',
        note: `a link is here (-> ${skillSrc}); \`install --force --from-package copy\` replaces it with a copy`,
      });
      assert.equal(lstatSync(resolve(linkBase, 'commit-changes')).isSymbolicLink(), true);

      const sameBase = resolve(sb.proj, 'same');
      copySkill(sb, sameBase);
      assert.deepEqual(copySkill(sb, sameBase), {
        action: 'skipped', path: resolve(sameBase, 'commit-changes'), reason: 'already-copied',
        note: 'already a copy of agent-almanac 9.9.9',
      });

      const olderBase = resolve(sb.proj, 'older');
      copySkill(sb, olderBase, { copyFrom: { name: 'agent-almanac', version: '1.0.0' } });
      assert.deepEqual(copySkill(sb, olderBase), {
        action: 'skipped', path: resolve(olderBase, 'commit-changes'), reason: 'other-version',
        note: 'already a copy of agent-almanac 1.0.0; `install --force --from-package copy` replaces it with agent-almanac 9.9.9 if it is unedited',
      });

      const userBase = resolve(sb.proj, 'user');
      mkdirSync(resolve(userBase, 'commit-changes'), { recursive: true });
      writeFileSync(resolve(userBase, 'commit-changes/SKILL.md'), USER_CONTENT);
      assert.deepEqual(copySkill(sb, userBase), {
        action: 'skipped', path: resolve(userBase, 'commit-changes'), reason: 'foreign',
        note: 'not installed by agent-almanac; left in place',
      });
      assert.equal(readFileSync(resolve(userBase, 'commit-changes/SKILL.md'), 'utf8'), USER_CONTENT);
    });
  });

  it('with --force replaces a link, a dangling link and an unedited copy', async () => {
    await inLinkSandbox(tmpRoot, 'force-replace', async (sb) => {
      const linkBase = resolve(sb.proj, 'link');
      mkdirSync(linkBase);
      symlinkSync(resolve(sb.src, 'skills/commit-changes'), resolve(linkBase, 'commit-changes'));
      const danglingBase = resolve(sb.proj, 'dangling');
      mkdirSync(danglingBase);
      symlinkSync(sb.gone, resolve(danglingBase, 'commit-changes'));
      const olderBase = resolve(sb.proj, 'older');
      copySkill(sb, olderBase, { copyFrom: { name: 'agent-almanac', version: '1.0.0' } });

      for (const base of [linkBase, danglingBase, olderBase]) {
        const entry = resolve(base, 'commit-changes');
        assert.deepEqual(copySkill(sb, base, { force: true }), { action: 'created', path: entry, details: 'copy' }, base);
        assert.equal(lstatSync(entry).isDirectory(), true, base);
        assert.equal(JSON.parse(readFileSync(resolve(entry, MARKER_NAME), 'utf8')).package.version, '9.9.9', base);
        assert.deepEqual(readdirSync(base), ['commit-changes'], `${base}: nothing staged is left`);
      }
    });
  });

  it('with --force replaces an unedited file copy together with its sidecar', async () => {
    await inLinkSandbox(tmpRoot, 'force-file', async (sb) => {
      const base = resolve(sb.proj, '.opencode/agents');
      copyAgentFile(sb, base, { copyFrom: { name: 'agent-almanac', version: '1.0.0' } });
      assert.deepEqual(copyAgentFile(sb, base, { force: true }),
        { action: 'created', path: resolve(base, 'code-reviewer.md'), details: 'copy' });
      const marker = JSON.parse(readFileSync(resolve(base, `.code-reviewer.md${MARKER_NAME}`), 'utf8'));
      assert.equal(marker.package.version, '9.9.9');
      assert.deepEqual(readdirSync(base).sort(), [`.code-reviewer.md${MARKER_NAME}`, 'code-reviewer.md']);
    });
  });

  it('with --force keeps an edited copy and names the files', async () => {
    await inLinkSandbox(tmpRoot, 'force-edited', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base, { copyFrom: { name: 'agent-almanac', version: '1.0.0' } });
      editCopy(entry);
      assert.deepEqual(copySkill(sb, base, { force: true }),
        { action: 'skipped', path: entry, reason: 'edited', note: editedNote('replace') });
      assert.equal(readFileSync(resolve(entry, 'notes.md'), 'utf8'), USER_CONTENT);
      assert.equal(JSON.parse(readFileSync(resolve(entry, MARKER_NAME), 'utf8')).package.version, '1.0.0');
      assert.deepEqual(readdirSync(base), ['commit-changes']);
    });
  });

  it('with --force keeps a directory it did not write, empty or not', async () => {
    await inLinkSandbox(tmpRoot, 'force-foreign', async (sb) => {
      const fullBase = resolve(sb.proj, 'full');
      mkdirSync(resolve(fullBase, 'commit-changes'), { recursive: true });
      writeFileSync(resolve(fullBase, 'commit-changes/SKILL.md'), USER_CONTENT);
      const emptyBase = resolve(sb.proj, 'empty');
      mkdirSync(resolve(emptyBase, 'commit-changes'), { recursive: true });
      for (const base of [fullBase, emptyBase]) {
        assert.deepEqual(copySkill(sb, base, { force: true }), {
          action: 'skipped', path: resolve(base, 'commit-changes'), reason: 'foreign',
          note: 'not installed by agent-almanac; left in place',
        }, base);
      }
      assert.equal(readFileSync(resolve(fullBase, 'commit-changes/SKILL.md'), 'utf8'), USER_CONTENT);
      assert.deepEqual(readdirSync(resolve(emptyBase, 'commit-changes')), []);
    });
  });
});

describe('copy placement: the marker check (#606 part 2)', () => {
  // Each row starts from a valid copy and breaks the marker in one way. The
  // first row is the control: without it, a check that rejects everything
  // would pass every other row.
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-marker-')));
  });

  after(() => rmTree(tmpRoot));

  /** A fresh copy, its marker rewritten by `change`; returns the entry path. */
  async function withMarker(name, change, fn) {
    await inLinkSandbox(tmpRoot, name, async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base);
      const markerPath = resolve(entry, MARKER_NAME);
      const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
      change(marker, markerPath, sb);
      await fn(entry, sb);
    });
  }

  it('accepts the marker the copy was written with (control)', async () => {
    await withMarker('control', () => {}, (entry) => {
      assert.equal(placement.readOwnedMarker(entry).entry, 'commit-changes');
      assert.equal(placement.classify(entry).kind, 'copy');
    });
  });

  it('a directory with no marker is not a copy, and not an unreadable one', async () => {
    await withMarker('none', (marker, markerPath) => rmSync(markerPath), (entry) => {
      assert.equal(placement.readOwnedMarker(entry), null);
      assert.deepEqual(placement.classify(entry), { kind: 'foreign', isDir: true, markerUnreadable: false });
    });
  });

  it('a marker that is not JSON is refused and reported unreadable', async () => {
    await withMarker('garbage', (marker, markerPath) => writeFileSync(markerPath, 'not json {'), (entry) => {
      assert.equal(placement.readOwnedMarker(entry), null);
      assert.deepEqual(placement.classify(entry), { kind: 'foreign', isDir: true, markerUnreadable: true });
    });
  });

  it('a marker with another schema value is refused', async () => {
    await withMarker('schema', (marker, markerPath) => {
      writeFileSync(markerPath, JSON.stringify({ ...marker, agentAlmanacCopy: 2 }));
    }, (entry) => assert.equal(placement.readOwnedMarker(entry), null));
  });

  it('a marker naming another entry is refused', async () => {
    await withMarker('entry', (marker, markerPath) => {
      writeFileSync(markerPath, JSON.stringify({ ...marker, entry: 'other-skill' }));
    }, (entry) => assert.equal(placement.readOwnedMarker(entry), null));
  });

  it('a marker that is a symlink is refused, even to a valid marker', async () => {
    await withMarker('symlinked', (marker, markerPath, sb) => {
      const real = resolve(sb.root, 'real-marker.json');
      writeFileSync(real, JSON.stringify(marker));
      rmSync(markerPath);
      symlinkSync(real, markerPath);
    }, (entry) => assert.equal(placement.readOwnedMarker(entry), null));
  });

  it('a marker recording a path with .. is refused', async () => {
    await withMarker('dotdot', (marker, markerPath) => {
      writeFileSync(markerPath, JSON.stringify({ ...marker, files: { ...marker.files, '../outside.md': marker.files['SKILL.md'] } }));
    }, (entry) => assert.equal(placement.readOwnedMarker(entry), null));
  });

  it('a marker without a package version is refused', async () => {
    await withMarker('no-version', (marker, markerPath) => {
      writeFileSync(markerPath, JSON.stringify({ ...marker, package: { name: 'agent-almanac' } }));
    }, (entry) => assert.equal(placement.readOwnedMarker(entry), null));
  });
});

describe('copy placement: what counts as edited (#606 part 2)', () => {
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-diff-')));
  });

  after(() => rmTree(tmpRoot));

  /** A fresh copy with a nested file; fn gets the entry and its marker. */
  async function withCopy(name, fn) {
    await inLinkSandbox(tmpRoot, name, async (sb) => {
      const src = resolve(sb.src, 'skills/commit-changes');
      mkdirSync(resolve(src, 'references'));
      writeFileSync(resolve(src, 'references/EXAMPLES.md'), EXAMPLES_TEXT);
      const base = resolve(sb.proj, '.agents/skills');
      copySkill(sb, base);
      const entry = resolve(base, 'commit-changes');
      await fn(entry, placement.readOwnedMarker(entry));
    });
  }

  const none = { modified: [], added: [], missing: [] };

  it('names modified, added and missing files, and counts an added link as added', async () => {
    await withCopy('diff', (entry, marker) => {
      assert.deepEqual(placement.diffCopy(entry, marker), none, 'control: a fresh copy is unedited');
      writeFileSync(resolve(entry, 'SKILL.md'), 'rewritten\n');
      writeFileSync(resolve(entry, 'notes.md'), USER_CONTENT);
      symlinkSync('SKILL.md', resolve(entry, 'link.md'));
      rmSync(resolve(entry, 'references/EXAMPLES.md'));
      assert.deepEqual(placement.diffCopy(entry, marker),
        { modified: ['SKILL.md'], added: ['link.md', 'notes.md'], missing: ['references/EXAMPLES.md'] });
    });
  });

  it('a marker-named file below the root of a copy counts as added: the skip is root-anchored (F7)', async () => {
    await withCopy('nested-marker', (entry, marker) => {
      writeFileSync(resolve(entry, `references/${MARKER_NAME}`), USER_CONTENT);
      assert.deepEqual(placement.diffCopy(entry, marker), { ...none, added: [`references/${MARKER_NAME}`] });
    });
  });

  it('a CRLF-only rewrite is not an edit; one more byte is (D1)', async () => {
    await withCopy('crlf', (entry, marker) => {
      const crlf = LINK_FIXTURE.skill.replace(/\n/g, '\r\n');
      writeFileSync(resolve(entry, 'SKILL.md'), crlf);
      assert.deepEqual(placement.diffCopy(entry, marker), none);
      writeFileSync(resolve(entry, 'SKILL.md'), `${crlf}x`);
      assert.deepEqual(placement.diffCopy(entry, marker), { ...none, modified: ['SKILL.md'] });
    });
  });

  it('OS and editor junk the marker does not record is not an edit (D1)', async () => {
    await withCopy('junk', (entry, marker) => {
      for (const junk of ['.DS_Store', 'Thumbs.db', 'desktop.ini', '.SKILL.md.swp', '#SKILL.md#', 'references/.DS_Store']) {
        writeFileSync(resolve(entry, junk), 'junk');
      }
      symlinkSync('user@host.1234', resolve(entry, '.#SKILL.md'));
      mkdirSync(resolve(entry, '__pycache__'));
      writeFileSync(resolve(entry, '__pycache__/tool.cpython-312.pyc'), 'junk');
      assert.deepEqual(placement.diffCopy(entry, marker), none);
      // A `~` backup is not junk (D1-amended): it can hold the only copy of an edit.
      writeFileSync(resolve(entry, 'SKILL.md~'), USER_CONTENT);
      writeFileSync(resolve(entry, 'notes.md'), USER_CONTENT);
      assert.deepEqual(placement.diffCopy(entry, marker), { ...none, added: ['SKILL.md~', 'notes.md'] },
        'control: a real file still counts, and so does a ~ backup');
    });
  });

  // Review round 1 (AD-1, DL-1, F1): junk was matched against every segment of
  // a path, so a user's directory named like an editor file hid everything in
  // it, and uninstall, sync, scatter and install --force deleted those files
  // with the copy. Junk is now matched by an entry's own name (D1-amended).

  it('a user\'s files under a directory named like junk count as added: junk is matched by an entry\'s own name (D1-amended)', async () => {
    await withCopy('junk-named-dirs', (entry, marker) => {
      for (const rel of ['notes~/plan.md', '#drafts#/plan.md', '.#work/plan.md', '.plans.swp/plan.md']) {
        mkdirSync(resolve(entry, dirname(rel)));
        writeFileSync(resolve(entry, rel), USER_CONTENT);
      }
      assert.deepEqual(placement.diffCopy(entry, marker),
        { ...none, added: ['#drafts#/plan.md', '.#work/plan.md', '.plans.swp/plan.md', 'notes~/plan.md'] });
    });
  });

  it('a user\'s file named like a backup counts as added: `~` is not junk (D1-amended)', async () => {
    await withCopy('tilde-file', (entry, marker) => {
      writeFileSync(resolve(entry, 'ideas~'), USER_CONTENT);
      assert.deepEqual(placement.diffCopy(entry, marker), { ...none, added: ['ideas~'] });
    });
  });

  it('under __pycache__ only bytecode is junk: a user\'s file there counts as added (D1-amended)', async () => {
    await withCopy('pycache', (entry, marker) => {
      mkdirSync(resolve(entry, '__pycache__'));
      writeFileSync(resolve(entry, '__pycache__/x.cpython-312.pyc'), 'junk');
      writeFileSync(resolve(entry, '__pycache__/x.opt-1.pyo'), 'junk');
      assert.deepEqual(placement.diffCopy(entry, marker), none, 'control: bytecode alone is junk');
      writeFileSync(resolve(entry, '__pycache__/notes.md'), USER_CONTENT);
      assert.deepEqual(placement.diffCopy(entry, marker), { ...none, added: ['__pycache__/notes.md'] });
    });
  });

  it('SKILL.md renamed to SKILL.md~ and edited makes the copy edited (D1-amended)', async () => {
    // `missing` alone never blocks removal, so this was junk plus a missing
    // file, and the edit went with the copy (DL-2).
    await withCopy('renamed-backup', (entry, marker) => {
      renameSync(resolve(entry, 'SKILL.md'), resolve(entry, 'SKILL.md~'));
      writeFileSync(resolve(entry, 'SKILL.md~'), USER_CONTENT, { flag: 'a' });
      assert.deepEqual(placement.diffCopy(entry, marker), { modified: [], added: ['SKILL.md~'], missing: ['SKILL.md'] });
      assert.deepEqual(placement.ownership(entry, placement.classify(entry), 'remove'), {
        removable: false, reason: 'edited',
        note: 'edited since it was copied (added: SKILL.md~); kept, delete it by hand to remove it',
      });
    });
  });
});

describe('copy placement: the uninstall guard (#606 part 2)', () => {
  // removeEntry is what uninstall, scatter and sync's remove half reach. Once
  // it can delete a directory, the marker check is all that keeps a user's
  // directory, so every row here that keeps something is a row the guard
  // alone decides.
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-guard-')));
  });

  after(() => rmTree(tmpRoot));

  const KEPT = 'not installed by agent-almanac; left in place';

  it('removes an unedited directory copy and leaves nothing beside it', async () => {
    await inLinkSandbox(tmpRoot, 'dir', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      copySkill(sb, base);
      assert.deepEqual(placement.removeEntry(base, 'commit-changes'),
        { action: 'removed', path: resolve(base, 'commit-changes'), details: 'copy' });
      assert.deepEqual(readdirSync(base), []);
    });
  });

  it('removes an unedited file copy and its sidecar', async () => {
    await inLinkSandbox(tmpRoot, 'file', async (sb) => {
      const base = resolve(sb.proj, '.opencode/agents');
      copyAgentFile(sb, base);
      assert.deepEqual(placement.removeEntry(base, 'code-reviewer.md'),
        { action: 'removed', path: resolve(base, 'code-reviewer.md'), details: 'copy' });
      assert.deepEqual(readdirSync(base), []);
    });
  });

  it('keeps an edited copy and names the files; its dry run predicts that', async () => {
    await inLinkSandbox(tmpRoot, 'edited', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base);
      editCopy(entry);
      const kept = { action: 'skipped', path: entry, reason: 'edited', note: editedNote('remove') };
      assert.deepEqual(placement.removeEntry(base, 'commit-changes', { dryRun: true }), kept);
      assert.deepEqual(placement.removeEntry(base, 'commit-changes'), kept);
      assert.equal(readFileSync(resolve(entry, 'notes.md'), 'utf8'), USER_CONTENT);
    });
  });

  it('keeps a directory it did not write', async () => {
    await inLinkSandbox(tmpRoot, 'foreign', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      mkdirSync(resolve(base, 'commit-changes'), { recursive: true });
      writeFileSync(resolve(base, 'commit-changes/SKILL.md'), USER_CONTENT);
      assert.deepEqual(placement.removeEntry(base, 'commit-changes'),
        { action: 'skipped', path: resolve(base, 'commit-changes'), reason: 'foreign', note: KEPT });
      assert.equal(readFileSync(resolve(base, 'commit-changes/SKILL.md'), 'utf8'), USER_CONTENT);
    });
  });

  it('keeps an empty directory it did not write', async () => {
    // Nothing in it can count as added, so only the missing marker keeps it.
    await inLinkSandbox(tmpRoot, 'empty', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      mkdirSync(resolve(base, 'commit-changes'), { recursive: true });
      assert.deepEqual(placement.removeEntry(base, 'commit-changes'),
        { action: 'skipped', path: resolve(base, 'commit-changes'), reason: 'foreign', note: KEPT });
      assert.equal(lstatSync(resolve(base, 'commit-changes')).isDirectory(), true);
    });
  });

  it('keeps a copy of a copy made under another name', async () => {
    // `cp -r` of the CLI's copy carries a marker whose files all match; only
    // its `entry` says it was not written at this name.
    await inLinkSandbox(tmpRoot, 'cp-r', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      copySkill(sb, base);
      cpSync(resolve(base, 'commit-changes'), resolve(base, 'my-variant'), { recursive: true });
      assert.deepEqual(placement.removeEntry(base, 'my-variant'),
        { action: 'skipped', path: resolve(base, 'my-variant'), reason: 'foreign', note: KEPT });
      assert.equal(readFileSync(resolve(base, 'my-variant/SKILL.md'), 'utf8'), LINK_FIXTURE.skill);
    });
  });

  it('removes a copy whose only change is a missing file, or CRLF and junk', async () => {
    await inLinkSandbox(tmpRoot, 'removable', async (sb) => {
      const missingBase = resolve(sb.proj, 'missing');
      copySkill(sb, missingBase);
      rmSync(resolve(missingBase, 'commit-changes/SKILL.md'));
      const crlfBase = resolve(sb.proj, 'crlf');
      copySkill(sb, crlfBase);
      writeFileSync(resolve(crlfBase, 'commit-changes/SKILL.md'), LINK_FIXTURE.skill.replace(/\n/g, '\r\n'));
      writeFileSync(resolve(crlfBase, 'commit-changes/.DS_Store'), 'junk');
      for (const base of [missingBase, crlfBase]) {
        assert.deepEqual(placement.removeEntry(base, 'commit-changes'),
          { action: 'removed', path: resolve(base, 'commit-changes'), details: 'copy' }, base);
        assert.deepEqual(readdirSync(base), [], base);
      }
    });
  });

  it('keeps a copy holding a user\'s file under a directory named like junk, or SKILL.md renamed to SKILL.md~ and edited, naming the file (D1-amended)', async () => {
    // At 2fd66b6f7 each of these was removed, the user's file with it (AD-1, DL-1, DL-2).
    await inLinkSandbox(tmpRoot, 'junk-shaped', async (sb) => {
      for (const [dir, rel] of [['emacs-dir', '#drafts#/plan.md'], ['tilde-dir', 'notes~/plan.md'], ['renamed', 'SKILL.md~']]) {
        const base = resolve(sb.proj, dir);
        const entry = resolve(base, 'commit-changes');
        copySkill(sb, base);
        if (rel === 'SKILL.md~') {
          renameSync(resolve(entry, 'SKILL.md'), resolve(entry, rel));
          writeFileSync(resolve(entry, rel), USER_CONTENT, { flag: 'a' });
        } else {
          mkdirSync(resolve(entry, dirname(rel)));
          writeFileSync(resolve(entry, rel), USER_CONTENT);
        }
        assert.deepEqual(placement.removeEntry(base, 'commit-changes'), {
          action: 'skipped', path: entry, reason: 'edited',
          note: `edited since it was copied (added: ${rel}); kept, delete it by hand to remove it`,
        }, rel);
        assert.ok(readFileSync(resolve(entry, rel), 'utf8').endsWith(USER_CONTENT), rel);
      }
    });
  });

  it('claude-code\'s agents copy, where users keep their own agents: archive~/my-agent.md survives uninstall (D1-amended)', async () => {
    const site = LINK_SITES.find((s) => s.site === 'claude-code agents directory');
    await inLinkSandbox(tmpRoot, 'claude-agents-archive', async (sb) => {
      const adapter = site.adapter();
      const item = linkItem(site, sb);
      const path = site.path(sb, 'project');
      assert.deepEqual(await adapter.install(item, sb.proj, 'project', { almanacRoot: sb.src, placement: 'copy', copyFrom: COPY_FROM }),
        { action: 'created', path, details: 'copy' });
      mkdirSync(resolve(path, 'archive~'));
      writeFileSync(resolve(path, 'archive~/my-agent.md'), USER_CONTENT);
      assert.deepEqual(await adapter.uninstall(item, sb.proj, 'project', {}), {
        action: 'skipped', path, reason: 'edited',
        note: 'edited since it was copied (added: archive~/my-agent.md); kept, delete it by hand to remove it',
      });
      assert.equal(readFileSync(resolve(path, 'archive~/my-agent.md'), 'utf8'), USER_CONTENT);
    });
  });

  it('removeEntry, clearForInstall and placeCopy refuse a name that leaves their directory (F1)', async () => {
    // A link is the one thing the guard lets the CLI remove without a marker,
    // so a link outside the directory is what containment alone protects.
    await inLinkSandbox(tmpRoot, 'containment', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      mkdirSync(base, { recursive: true });
      const planted = resolve(sb.proj, 'planted-link');
      symlinkSync(sb.gone, planted);
      const outside = { message: new RegExp(`^Refusing a path outside ${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: `) };
      assert.throws(() => placement.removeEntry(base, '../../planted-link'), outside);
      assert.throws(() => placement.clearForInstall(base, '../../planted-link', { force: true }), outside);
      assert.throws(() => copySkill(sb, base, { name: '../../planted-link', force: true }), outside);
      assert.equal(lstatSync(planted).isSymbolicLink(), true, 'the link outside the directory survives');
    });
  });

  it('link-mode install --force replaces an unedited copy with a link, and keeps an edited one', async () => {
    // The third path through the guard: clearForInstall, under a plain install --force.
    await inLinkSandbox(tmpRoot, 'link-force', async (sb) => {
      const item = { type: 'skill', id: 'commit-changes', sourceDir: resolve(sb.src, 'skills/commit-changes') };
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      const adapter = new UniversalAdapter();

      copySkill(sb, base);
      assert.deepEqual(await adapter.install(item, sb.proj, 'project', { almanacRoot: sb.src, force: true }),
        { action: 'created', path: entry });
      assert.equal(readlinkSync(entry), '../../../src/skills/commit-changes');

      rmSync(entry);
      copySkill(sb, base);
      editCopy(entry);
      assert.deepEqual(await adapter.install(item, sb.proj, 'project', { almanacRoot: sb.src, force: true }),
        { action: 'skipped', path: entry, reason: 'edited', note: editedNote('replace') });
      assert.equal(lstatSync(entry).isDirectory(), true);
      assert.equal(readFileSync(resolve(entry, 'notes.md'), 'utf8'), USER_CONTENT);
    });
  });
});

describe('copy placement: a remove or replace that fails part way says what it left (review round 1)', () => {
  // A staging directory is skipped by every listing, so one left behind is
  // seen by nothing after the run that made it (AD-3, DL-4, F2). Each row
  // makes one step fail with a mode bit: rename(2) of a directory to another
  // parent needs write permission on the directory itself, and deleting a
  // file needs it on the directory holding the file.
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-partial-')));
  });

  after(() => rmTree(tmpRoot));

  /** Give the sandbox's skill a subdirectory, so one can be made read-only. */
  const addReferences = (sb) => {
    mkdirSync(resolve(sb.src, 'skills/commit-changes/references'));
    writeFileSync(resolve(sb.src, 'skills/commit-changes/references/EXAMPLES.md'), EXAMPLES_TEXT);
  };
  const stagingDirs = (base) => readdirSync(base).filter((name) => name.startsWith(placement.STAGING_PREFIX));
  /** Make every directory under `dir` writable again, wherever a row moved it, so the teardown can delete it. */
  const unlock = (dir) => {
    chmodSync(dir, 0o755);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) unlock(resolve(dir, entry.name));
    }
  };

  it('a refused rename leaves no staging directory, and the error is the rename\'s (removeEntry)', { skip: NO_MODE_BITS }, async () => {
    await inLinkSandbox(tmpRoot, 'rename-refused', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base);
      chmodSync(entry, 0o555);
      try {
        assert.throws(() => placement.removeEntry(base, 'commit-changes'), { code: 'EACCES', syscall: 'rename' });
        assert.deepEqual(readdirSync(base), ['commit-changes'], 'the copy stays, and no staging directory is left beside it');
      } finally {
        unlock(base);
      }
    });
  });

  it('a copy that left its path but could not be deleted throws, saying so and naming where it is (removeEntry)', { skip: NO_MODE_BITS }, async () => {
    await inLinkSandbox(tmpRoot, 'delete-refused', async (sb) => {
      addReferences(sb);
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base);
      chmodSync(resolve(entry, 'references'), 0o555);
      try {
        let thrown = null;
        try { placement.removeEntry(base, 'commit-changes'); } catch (err) { thrown = err; }
        const staging = stagingDirs(base);
        assert.equal(staging.length, 1, `exactly one staging directory: ${staging}`);
        const tail = `; ${entry} has left its install path, and what is left of it is in ${resolve(base, staging[0])}: delete that by hand`;
        assert.ok(thrown?.message.endsWith(tail), `expected a message ending ${JSON.stringify(tail)}, got ${thrown?.message}`);
        assert.equal(existsSync(entry), false, 'the entry has left its install path');
      } finally {
        unlock(base);
      }
    });
  });

  it('link-mode install --force over a copy whose rename is refused leaves no staging directory (clearForInstall)', { skip: NO_MODE_BITS }, async () => {
    await inLinkSandbox(tmpRoot, 'force-rename-refused', async (sb) => {
      const item = { type: 'skill', id: 'commit-changes', sourceDir: resolve(sb.src, 'skills/commit-changes') };
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base);
      chmodSync(entry, 0o555);
      try {
        await assert.rejects(new UniversalAdapter().install(item, sb.proj, 'project', { almanacRoot: sb.src, force: true }),
          { code: 'EACCES', syscall: 'rename' });
        assert.deepEqual(readdirSync(base), ['commit-changes'], 'the copy stays, and no staging directory is left beside it');
      } finally {
        unlock(base);
      }
    });
  });

  it('install --force --from-package copy over a copy whose old files cannot be deleted reports the new copy, naming the leftover (placeCopy)', { skip: NO_MODE_BITS }, async () => {
    await inLinkSandbox(tmpRoot, 'replace-cleanup-refused', async (sb) => {
      addReferences(sb);
      const base = resolve(sb.proj, '.agents/skills');
      const entry = resolve(base, 'commit-changes');
      copySkill(sb, base, { copyFrom: { name: 'agent-almanac', version: '1.0.0' } });
      chmodSync(resolve(entry, 'references'), 0o555);
      try {
        const result = copySkill(sb, base, { force: true });
        const staging = stagingDirs(base);
        assert.equal(staging.length, 1, `exactly one staging directory: ${staging}`);
        assert.deepEqual(result, {
          action: 'created', path: entry, details: 'copy',
          note: `could not delete ${resolve(base, staging[0])} (EACCES); delete it by hand`,
        });
        assert.equal(JSON.parse(readFileSync(resolve(entry, MARKER_NAME), 'utf8')).package.version, '9.9.9', 'the new copy is in place');
      } finally {
        unlock(base);
      }
    });
  });
});

describe('copy placement at every link site (#606 part 2)', () => {
  // The AC tests claude-code and universal and leaves the rest to shared
  // logic; this makes that literal for all fourteen sites, at every scope each
  // declares (critique F4: one row per site, not per adapter, so the three
  // sites that are not a skill directory are covered too).
  let tmpRoot;

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-sites-')));
  });

  after(() => rmTree(tmpRoot));

  for (const site of LINK_SITES) {
    for (const scope of site.scopes) {
      it(`${site.site} (${scope}): install copies, the listing shows the copy alone, uninstall removes it`, async () => {
        await inLinkSandbox(tmpRoot, `${siteSlug(site)}-${scope}`, async (sb) => {
          const adapter = site.adapter();
          const item = linkItem(site, sb);
          const path = site.path(sb, scope);
          const opts = { almanacRoot: sb.src, placement: 'copy', copyFrom: COPY_FROM };

          assert.deepEqual(await adapter.install(item, sb.proj, scope, opts), { action: 'created', path, details: 'copy' });
          assert.equal(lstatSync(path).isSymbolicLink(), false, 'a copy, not a link');
          assert.deepEqual(placement.readOwnedMarker(path)?.package, COPY_FROM);

          // Exactly one entry: a sidecar or a staging directory is not an item.
          const listing = await adapter.listInstalled(sb.proj, scope);
          assert.deepEqual(listing.map((entry) => [entry.path, entry.broken, entry.copy]), [[path, false, COPY_FROM]]);

          assert.deepEqual(await adapter.install(item, sb.proj, scope, opts),
            { action: 'skipped', path, reason: 'already-copied', note: 'already a copy of agent-almanac 9.9.9' });

          const removed = site.site === 'cursor skill' ? { action: 'removed', path } : { action: 'removed', path, details: 'copy' };
          assert.deepEqual(await adapter.uninstall(item, sb.proj, scope, {}), removed);
          assert.deepEqual(readdirSync(dirname(path)), [], 'neither the copy, its marker nor a staging directory is left');
        });
      });
    }
  }

  it('claude-code\'s audit says the agents directory is a copy', async () => {
    const site = LINK_SITES.find((s) => s.site === 'claude-code agents directory');
    await inLinkSandbox(tmpRoot, 'claude-agents-audit', async (sb) => {
      const adapter = site.adapter();
      await adapter.install(linkItem(site, sb), sb.proj, 'project', { almanacRoot: sb.src, placement: 'copy', copyFrom: COPY_FROM });
      assert.deepEqual(await adapter.audit(sb.proj, 'project'),
        { framework: 'Claude Code', ok: ['agents directory is a copy'], warnings: [], errors: [] });
    });
  });

  it('a staging directory a killed copy left behind is not listed', async () => {
    await inLinkSandbox(tmpRoot, 'staging-left', async (sb) => {
      const base = resolve(sb.proj, '.agents/skills');
      mkdirSync(resolve(base, '.agent-almanac-staging-AbC123/commit-changes'), { recursive: true });
      writeFileSync(resolve(base, '.agent-almanac-staging-AbC123/commit-changes/SKILL.md'), LINK_FIXTURE.skill);
      assert.deepEqual(await new UniversalAdapter().listInstalled(sb.proj, 'project'), []);
    });
  });
});

describe('audit reports copies: version drift, edits, unreadable markers (#606 part 2)', () => {
  // auditAll's fifth argument is the running CLI's own package (D3). Every
  // copy finding is a warning, so the exit code is unchanged (D2).
  let tmpRoot;
  const REFERENCE = { name: 'agent-almanac', version: '9.9.9' };
  const DRIFT = { name: 'agent-almanac', version: '0.0.0-drift' };

  before(() => {
    tmpRoot = realpathSync(mkdtempSync(resolve(tmpdir(), 'almanac-copy-audit-')));
  });

  after(() => rmTree(tmpRoot));

  /** Copy the sandbox's skill into .agents/skills under each name, from `copyFrom`. */
  const copyInto = (sb, names, copyFrom) => {
    for (const name of names) {
      placement.placeCopy({
        base: resolve(sb.proj, '.agents/skills'), name, source: resolve(sb.src, 'skills/commit-changes'),
        almanacRoot: sb.src, copyFrom, item: { type: 'skill', id: name },
      });
    }
  };

  it('warns about copies from another version than this CLI\'s, and only with a reference', async () => {
    await inLinkSandbox(tmpRoot, 'drift', async (sb) => {
      copyInto(sb, ['second-skill', 'commit-changes'], DRIFT);
      const [entry] = await auditAll([new UniversalAdapter()], sb.proj, 'project', false, REFERENCE);
      assert.deepEqual(entry, {
        framework: 'Universal (.agents/)',
        ok: ['2 skills installed', '2 copies from agent-almanac 0.0.0-drift'],
        warnings: ['2 copies from agent-almanac 0.0.0-drift, while this CLI is agent-almanac 9.9.9: commit-changes, second-skill'],
        errors: [],
        crashed: false,
      });
      assert.equal(auditExitCode([entry]), AUDIT_EXIT.CLEAN);
      const [unreferenced] = await auditAll([new UniversalAdapter()], sb.proj, 'project');
      assert.deepEqual(unreferenced.warnings, [], 'no reference, no drift: every caller that predates it');
    });
  });

  it('does not warn about a copy from this CLI\'s own version (control)', async () => {
    await inLinkSandbox(tmpRoot, 'current', async (sb) => {
      copyInto(sb, ['commit-changes'], REFERENCE);
      const [entry] = await auditAll([new UniversalAdapter()], sb.proj, 'project', false, REFERENCE);
      assert.deepEqual(entry.ok, ['1 skills installed', '1 copy from agent-almanac 9.9.9']);
      assert.deepEqual(entry.warnings, []);
    });
  });

  it('warns about an edited copy and an unreadable marker, and exits 0', async () => {
    await inLinkSandbox(tmpRoot, 'edited', async (sb) => {
      copyInto(sb, ['commit-changes', 'other-skill'], REFERENCE);
      const skills = resolve(sb.proj, '.agents/skills');
      editCopy(resolve(skills, 'commit-changes'));
      writeFileSync(resolve(skills, `other-skill/${MARKER_NAME}`), 'not json {');
      const [entry] = await auditAll([new UniversalAdapter()], sb.proj, 'project', false, REFERENCE);
      assert.deepEqual(entry.warnings, [
        '1 copy edited since copied, which uninstall keeps: commit-changes',
        '1 entry with a copy marker agent-almanac cannot read, counted as not installed by it: other-skill',
      ]);
      assert.equal(auditExitCode([entry]), AUDIT_EXIT.CLEAN);
    });
  });

  it('a copy holding a file it cannot read is reported not checked for edits, beside the other copies\' OK lines', { skip: NO_MODE_BITS }, async () => {
    // copyFindings() catches one copy's failed hash, so it cannot take the
    // version lines of the others with it (review round 1, F5: unpinned).
    await inLinkSandbox(tmpRoot, 'unreadable-file', async (sb) => {
      copyInto(sb, ['commit-changes', 'other-skill'], REFERENCE);
      const unreadable = resolve(sb.proj, '.agents/skills/commit-changes/SKILL.md');
      chmodSync(unreadable, 0o000);
      try {
        const [entry] = await auditAll([new UniversalAdapter()], sb.proj, 'project', false, REFERENCE);
        assert.deepEqual(entry, {
          framework: 'Universal (.agents/)',
          ok: ['2 skills installed', '2 copies from agent-almanac 9.9.9'],
          warnings: [`1 copy not checked for edits: commit-changes (EACCES: permission denied, open '${unreadable}')`],
          errors: [],
          crashed: false,
        });
        assert.equal(auditExitCode([entry]), AUDIT_EXIT.CLEAN);
      } finally {
        chmodSync(unreadable, 0o644);
      }
    });
  });

  it('a copy outlives its package: with the source gone, audit finds nothing wrong', async () => {
    await inLinkSandbox(tmpRoot, 'source-gone', async (sb) => {
      copyInto(sb, ['commit-changes'], REFERENCE);
      rmTree(sb.src);
      const [entry] = await auditAll([new UniversalAdapter()], sb.proj, 'project', false, REFERENCE);
      assert.deepEqual(entry, {
        framework: 'Universal (.agents/)',
        ok: ['1 skills installed', '1 copy from agent-almanac 9.9.9'],
        warnings: [],
        errors: [],
        crashed: false,
      });
    });
  });

  it('a listing that throws is a warning beside the adapter\'s own findings, never a crash (F5)', async () => {
    class ListThrowsAdapter {
      static displayName = 'Lister';
      async audit() { return { framework: 'Lister', ok: [], warnings: [], errors: ['1 broken links'] }; }
      async listInstalled() { throw new Error('EACCES: cannot list'); }
    }
    class AuditOnlyAdapter {
      static displayName = 'Audit only';
      async audit() { return { framework: 'Audit only', ok: ['fine'], warnings: [], errors: [] }; }
    }
    const results = await auditAll([new ListThrowsAdapter(), new AuditOnlyAdapter()], tmpRoot, 'project', false, REFERENCE);
    assert.deepEqual(results, [
      { framework: 'Lister', ok: [], warnings: ['copies not checked: EACCES: cannot list'], errors: ['1 broken links'], crashed: false },
      { framework: 'Audit only', ok: ['fine'], warnings: [], errors: [], crashed: false },
    ]);
    assert.equal(auditExitCode(results), AUDIT_EXIT.FINDINGS, 'the finding survives the failed copy check');
  });

  it('a listing that is not a list is a warning too, never a crash (#439\'s class)', async () => {
    // A third-party adapter is duck-typed; the copy findings run outside the
    // try that decides `crashed`, so they must not throw out of auditAll.
    class OddListAdapter {
      static displayName = 'Odd';
      async audit() { return { framework: 'Odd', ok: ['fine'], warnings: [], errors: [] }; }
      async listInstalled() { return {}; }
    }
    const [entry] = await auditAll([new OddListAdapter()], tmpRoot, 'project', false, REFERENCE);
    assert.equal(entry.crashed, false);
    assert.deepEqual(entry.ok, ['fine']);
    assert.equal(entry.warnings.length, 1, entry.warnings.join('\n'));
    assert.match(entry.warnings[0], /^copies not checked: /);
  });

  it('lists each adapter once and hands that listing to its audit', async () => {
    // On the /mnt 9p mount one claude-code listing of this checkout took
    // about 2.6 s, so a second listing for the copy findings doubled `audit`.
    class CountingAdapter extends UniversalAdapter {
      listings = 0;
      async listInstalled(...args) { this.listings += 1; return super.listInstalled(...args); }
    }
    await inLinkSandbox(tmpRoot, 'list-once', async (sb) => {
      copyInto(sb, ['commit-changes'], REFERENCE);
      const adapter = new CountingAdapter();
      const [entry] = await auditAll([adapter], sb.proj, 'project', false, REFERENCE);
      assert.equal(adapter.listings, 1);
      assert.deepEqual(entry.ok, ['1 skills installed', '1 copy from agent-almanac 9.9.9']);
    });
  });
});
