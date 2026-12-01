/**
 * Tests for `scripts/build-antigravity-plugin.js` (#1127).
 *
 * Uses synthetic miniature almanac trees so every output gate is proven able
 * to fail red (one broken gate per test) and pass green on a clean tree.
 * Always cleans up with `rmTree` from `./_tmp.js`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, readdirSync, existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { rmTree } from './_tmp.js';

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'build-antigravity-plugin.js');

const {
  OWNED_ROOT_ENTRIES, PLUGIN_NAME, loadInputs, emit, checkOutput,
} = await import(SCRIPT);

function fixture({
  skillIds = ['alpha', 'beta'],
  curatedIds = ['alpha'],
  agentIds = ['reviewer', 'planner'],
  version = '1.9.1',
  withLogo = true,
  totalSkills = null,
  totalAgents = null,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agy-plugin-fixture-'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: 'agent-almanac',
    version,
    author: { name: 'Philipp Thoss', url: 'https://github.com/pjt222' },
    repository: { type: 'git', url: 'https://github.com/pjt222/agent-almanac.git' },
    homepage: 'https://agentskills.io',
    license: 'MIT',
    pi: { skills: curatedIds.map((id) => `skills/${id}/SKILL.md`) },
  }, null, 2));
  writeFileSync(join(root, 'LICENSE'), 'MIT License\n');
  if (withLogo) {
    mkdirSync(join(root, 'viz', 'public'), { recursive: true });
    writeFileSync(join(root, 'viz', 'public', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');
  }
  // Repository directories that must NEVER be copied into the plugin bundle.
  mkdirSync(join(root, 'tests'), { recursive: true });
  writeFileSync(join(root, 'tests', 'dummy.txt'), 'test\n');
  mkdirSync(join(root, 'i18n', 'de'), { recursive: true });
  writeFileSync(join(root, 'i18n', 'de', 'dummy.md'), 'de\n');

  mkdirSync(join(root, 'skills'), { recursive: true });
  writeFileSync(join(root, 'skills', '_registry.yml'), yaml.dump({
    total_skills: totalSkills ?? skillIds.length,
    domains: {
      general: {
        description: 'General skills',
        skills: skillIds.map((id) => ({ id, path: `${id}/SKILL.md`, complexity: 'basic' })),
      },
    },
  }));
  for (const id of skillIds) {
    mkdirSync(join(root, 'skills', id), { recursive: true });
    writeFileSync(join(root, 'skills', id, 'SKILL.md'), `---\nname: ${id}\ndescription: Skill ${id} description.\n---\n\n# ${id}\n\nProcedure.\n`);
  }
  if (skillIds.includes('beta')) {
    mkdirSync(join(root, 'skills', 'beta', 'references'), { recursive: true });
    writeFileSync(join(root, 'skills', 'beta', 'references', 'extra.md'), '# Extra\n');
  }
  // Scaffolding that must never appear in emitted bundles.
  mkdirSync(join(root, 'skills', '_template'), { recursive: true });
  writeFileSync(join(root, 'skills', '_template', 'SKILL.md'), '---\nname: skill-name-here\ndescription: Template.\n---\n\n# Template\n');

  mkdirSync(join(root, 'agents'), { recursive: true });
  writeFileSync(join(root, 'agents', '_registry.yml'), yaml.dump({
    total_agents: totalAgents ?? agentIds.length,
    agents: agentIds.map((id) => ({ id, path: `${id}.md` })),
  }));
  for (const id of agentIds) {
    const model = id === 'planner' ? 'pro' : 'sonnet';
    writeFileSync(join(root, 'agents', `${id}.md`), `---\nname: ${id}\ndescription: Agent ${id} description.\ntools: [Read, Write, Grep, Glob]\nmodel: ${model}\n---\n\n# ${id}\n\nPersona.\n`);
  }
  writeFileSync(join(root, 'agents', '_template.md'), '---\nname: your-agent-name\ndescription: Template.\ntools: [Read]\nmodel: sonnet\n---\n\n# Template\n');

  return root;
}

function run(root, args, { json = true } = {}) {
  const res = spawnSync(process.execPath, [SCRIPT, '--root', root, ...(json ? ['--json'] : []), ...args], { encoding: 'utf8' });
  let summary = null;
  if (json) {
    try { summary = JSON.parse(res.stdout); } catch { /* exit 2 prints no JSON */ }
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, summary };
}

const gates = (summary) => [...new Set(summary.findings.map((f) => f.gate))].sort();

test('clean curated build: exit 0, exact owned root, no _template/viz/tests/i18n, agents translated', () => {
  const root = fixture();
  const out = join(root, 'out-curated');
  try {
    const r = run(root, ['--out', out]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(r.summary.ok, true);
    assert.equal(r.summary.written, true);
    assert.equal(r.summary.preset, 'curated');
    assert.equal(r.summary.skills, 1);
    assert.equal(r.summary.agents, 2);
    assert.deepEqual(readdirSync(out).sort(), [...OWNED_ROOT_ENTRIES].sort());
    assert.deepEqual(readdirSync(join(out, 'skills')).sort(), ['alpha']);
    assert.deepEqual(readdirSync(join(out, 'agents')).sort(), ['planner.md', 'reviewer.md']);
    assert.equal(existsSync(join(out, 'skills', '_template')), false);
    assert.equal(existsSync(join(out, 'agents', '_template.md')), false);
    assert.equal(existsSync(join(out, 'viz')), false);
    assert.equal(existsSync(join(out, 'tests')), false);
    assert.equal(existsSync(join(out, 'i18n')), false);

    // Claude `sonnet` omitted; valid Antigravity `pro` preserved; tools emitted as YAML sequence
    const rev = yaml.load(readFileSync(join(out, 'agents', 'reviewer.md'), 'utf8').match(/^---\n([\s\S]*?)\n---/)[1]);
    assert.deepEqual(rev.tools, ['read_file', 'write_file']);
    assert.equal('model' in rev, false);
    const plan = yaml.load(readFileSync(join(out, 'agents', 'planner.md'), 'utf8').match(/^---\n([\s\S]*?)\n---/)[1]);
    assert.equal(plan.model, 'pro');

    // Manifest re-parsed
    const manifest = JSON.parse(readFileSync(join(out, 'plugin.json'), 'utf8'));
    assert.equal(manifest.name, PLUGIN_NAME);
    assert.equal(manifest.version, '1.9.1');
    assert.equal(manifest.logo, 'assets/logo.svg');
    assert.equal(manifest.repository, 'https://github.com/pjt222/agent-almanac');

    // Re-running --out over an existing clean plugin build succeeds in place
    const r2 = run(root, ['--out', out]);
    assert.equal(r2.status, 0, r2.stderr + r2.stdout);

    // String-format package.json author parses name and https url cleanly
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    pkg.author = 'Ada Lovelace <ada@example.org> (https://example.org/ada)';
    writeFileSync(join(root, 'package.json'), JSON.stringify(pkg, null, 2));
    const rStr = run(root, ['--out', out]);
    assert.equal(rStr.status, 0, rStr.stderr + rStr.stdout);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'plugin.json'), 'utf8')).author, {
      name: 'Ada Lovelace',
      url: 'https://example.org/ada',
    });
  } finally {
    rmTree(root);
  }
});

test('full preset, custom --skills, --agents none, and --check (both presets)', () => {
  const root = fixture();
  const outFull = join(root, 'out-full');
  const outCustom = join(root, 'out-custom');
  try {
    const rFull = run(root, ['--out', outFull, '--set', 'full']);
    assert.equal(rFull.status, 0, rFull.stderr + rFull.stdout);
    assert.deepEqual(readdirSync(join(outFull, 'skills')).sort(), ['alpha', 'beta']);
    assert.equal(existsSync(join(outFull, 'skills', 'beta', 'references', 'extra.md')), true);

    const rCustom = run(root, ['--out', outCustom, '--skills', 'beta', '--agents', 'none']);
    assert.equal(rCustom.status, 0, rCustom.stderr + rCustom.stdout);
    assert.equal(rCustom.summary.preset, 'custom');
    assert.equal(rCustom.summary.agents, 0);
    assert.equal(existsSync(join(outCustom, 'agents')), false);
    assert.deepEqual(readdirSync(join(outCustom, 'skills')).sort(), ['beta']);

    const rCheck = run(root, ['--check']);
    assert.equal(rCheck.status, 0, rCheck.stderr + rCheck.stdout);
    assert.equal(rCheck.summary.ok, true);
    assert.deepEqual(rCheck.summary.presets.map((p) => p.preset), ['curated', 'full']);
  } finally {
    rmTree(root);
  }
});

test('byte-ceiling gate: rejects SKILL.md body > 24,000 UTF-8 bytes and writes nothing to --out', () => {
  const root = fixture();
  const out = join(root, 'out-overcap');
  try {
    writeFileSync(join(root, 'skills', 'alpha', 'SKILL.md'), `---\nname: alpha\ndescription: Oversized.\n---\n\n${'a'.repeat(24001)}\n`);
    const r = run(root, ['--out', out]);
    assert.equal(r.status, 1);
    assert.equal(r.summary.written, false);
    assert.equal(existsSync(out), false);
    assert.deepEqual(gates(r.summary), ['byte-ceiling']);
  } finally {
    rmTree(root);
  }
});

test('symlink gate: rejects a symlink inside a skill tree and writes nothing to --out', () => {
  const root = fixture();
  const out = join(root, 'out-sym');
  try {
    symlinkSync(join(root, 'LICENSE'), join(root, 'skills', 'alpha', 'link.md'));
    const r = run(root, ['--out', out]);
    assert.equal(r.status, 1);
    assert.equal(r.summary.written, false);
    assert.equal(existsSync(out), false);
    assert.deepEqual(gates(r.summary), ['symlink']);
  } finally {
    rmTree(root);
  }
});

test('no-templates gate: rejects hidden/underscore dir or dot-file inside skill tree and deduplicates tampered template findings', () => {
  const root = fixture();
  const staged = mkdtempSync(join(tmpdir(), 'agy-plugin-tamper-'));
  try {
    mkdirSync(join(root, 'skills', 'alpha', '.hidden'), { recursive: true });
    writeFileSync(join(root, 'skills', 'alpha', '.hidden', 'x.md'), 'x\n');
    const r = run(root, ['--check', '--set', 'curated']);
    assert.equal(r.status, 1);
    assert.deepEqual(gates(r.summary), ['no-templates']);
    rmTree(join(root, 'skills', 'alpha', '.hidden'));

    // Hidden dot-file inside a skill tree (e.g. .env) is rejected (#1127 round 1, S5)
    writeFileSync(join(root, 'skills', 'alpha', '.env'), 'API_KEY=secret\n');
    const rEnv = run(root, ['--check', '--set', 'curated']);
    assert.equal(rEnv.status, 1);
    assert.deepEqual(gates(rEnv.summary), ['no-templates']);
    rmTree(join(root, 'skills', 'alpha', '.env'));

    // Tamper directly into emitted output: checkOutput catches _template exactly once (#1127 round 1, N4)
    const inputs = loadInputs(root, { set: 'curated', agents: 'all' });
    assert.deepEqual(emit(inputs, staged), []);
    writeFileSync(join(staged, 'agents', '_template.md'), '---\nname: _template\ndescription: x\ntools:\n  - read_file\n---\n');
    const res = checkOutput(staged, inputs);
    const tplFindings = res.findings.filter((f) => f.gate === 'no-templates' && f.path === 'agents/_template.md');
    assert.equal(tplFindings.length, 1, JSON.stringify(res.findings));
  } finally {
    rmTree(root);
    rmTree(staged);
  }
});

test('agent-schema gate: rejects zero-mapped-tools agent, CSV tools, unrecognized tool names, Claude model tier, and agents/*.md directory', () => {
  const root = fixture();
  const staged = mkdtempSync(join(tmpdir(), 'agy-plugin-agent-gate-'));
  try {
    writeFileSync(join(root, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: No mapped tools.\ntools: [Grep, Glob]\nmodel: sonnet\n---\n\nBody.\n');
    const r = run(root, ['--check', '--set', 'curated']);
    assert.equal(r.status, 1);
    assert.ok(gates(r.summary).includes('agent-schema'), JSON.stringify(r.summary.findings));

    // Restore valid reviewer, emit, then tamper with emitted agent frontmatter
    writeFileSync(join(root, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Valid.\ntools: [Read]\nmodel: sonnet\n---\n\nBody.\n');
    const inputs = loadInputs(root, { set: 'curated', agents: 'all' });
    assert.deepEqual(emit(inputs, staged), []);
    writeFileSync(join(staged, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Bad.\ntools: read_file, write_file\nmodel: opus\n---\n\nBody.\n');
    const checked = checkOutput(staged, inputs);
    const agentFindings = checked.findings.filter((f) => f.gate === 'agent-schema');
    assert.equal(agentFindings.length, 2, JSON.stringify(agentFindings));

    // Raw Claude / fake tool name inside YAML array is rejected (#1127 round 1, S2)
    writeFileSync(join(staged, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Bad tools.\ntools:\n  - Read\n  - TotallyFakeTool\n---\n\nBody.\n');
    const checkedTools = checkOutput(staged, inputs);
    assert.ok(checkedTools.findings.some((f) => f.gate === 'agent-schema' && /unrecognized Antigravity tool/.test(f.detail)), JSON.stringify(checkedTools.findings));

    // Directory named *.md inside agents/ produces agent-schema finding instead of throwing EISDIR (#1127 round 1, S1)
    mkdirSync(join(staged, 'agents', 'evil.md'), { recursive: true });
    const checkedDir = checkOutput(staged, inputs);
    assert.ok(checkedDir.findings.some((f) => f.gate === 'agent-schema' && f.path === 'agents/evil.md'), JSON.stringify(checkedDir.findings));
  } finally {
    rmTree(root);
    rmTree(staged);
  }
});

test('root-set, skill-shape, manifest, logo symlink, and exact ID set counts gates catch tampered output', () => {
  const root = fixture();
  const staged = mkdtempSync(join(tmpdir(), 'agy-plugin-gates-'));
  try {
    const inputs = loadInputs(root, { set: 'curated', agents: 'all' });
    assert.deepEqual(emit(inputs, staged), []);

    // Forbidden dir + nested SKILL.md + bad manifest version + missing logo field (#1127 round 1, S4)
    mkdirSync(join(staged, 'viz'), { recursive: true });
    mkdirSync(join(staged, 'skills', 'alpha', 'references'), { recursive: true });
    writeFileSync(join(staged, 'skills', 'alpha', 'references', 'SKILL.md'), '---\nname: nested\ndescription: bad\n---\n');
    const badManifest = JSON.parse(readFileSync(join(staged, 'plugin.json'), 'utf8'));
    badManifest.version = '0.0.0';
    delete badManifest.logo;
    writeFileSync(join(staged, 'plugin.json'), JSON.stringify(badManifest));

    const res = checkOutput(staged, inputs);
    const tripped = [...new Set(res.findings.map((f) => f.gate))].sort();
    assert.deepEqual(tripped, ['manifest', 'root-set', 'skill-shape']);
    assert.ok(res.findings.some((f) => f.gate === 'manifest' && /expected logo/.test(f.detail)), JSON.stringify(res.findings));

    // Exact ID set equality catches swapped skill with identical count (#1127 round 1, S3)
    rmTree(join(staged, 'skills', 'alpha'));
    mkdirSync(join(staged, 'skills', 'beta'), { recursive: true });
    writeFileSync(join(staged, 'skills', 'beta', 'SKILL.md'), '---\nname: beta\ndescription: Swapped.\n---\n\nBody.\n');
    const resSwap = checkOutput(staged, inputs);
    assert.ok(resSwap.findings.some((f) => f.gate === 'counts' && f.detail.includes('missing: alpha') && f.detail.includes('unexpected: beta')), JSON.stringify(resSwap.findings));

    // Dangling symlink at viz/public/logo.svg is caught by the symlink gate, not silently dropped (#1127 round 1, S4)
    rmTree(join(root, 'viz', 'public', 'logo.svg'));
    symlinkSync(join(root, 'no-such-logo.svg'), join(root, 'viz', 'public', 'logo.svg'));
    const rLogo = run(root, ['--check', '--set', 'curated']);
    assert.equal(rLogo.status, 1);
    assert.ok(gates(rLogo.summary).includes('symlink'), JSON.stringify(rLogo.summary.findings));
  } finally {
    rmTree(root);
    rmTree(staged);
  }
});

test('exit 2 on unsafe --out (root, ancestor, symlinked parent, dangling symlink, foreign dir), invalid flags, and bad registries', () => {
  const root = fixture();
  const foreignOut = join(root, 'foreign');
  const outer = mkdtempSync(join(tmpdir(), 'agy-plugin-out-guards-'));
  try {
    mkdirSync(foreignOut, { recursive: true });
    writeFileSync(join(foreignOut, 'keep-me.txt'), 'precious\n');

    // Symlinked parent into guarded skills/ (#1127 round 1, B1)
    const symSkills = join(outer, 'sym-skills');
    symlinkSync(join(root, 'skills'), symSkills);
    assert.equal(run(root, ['--out', join(symSkills, 'pwned')], { json: false }).status, 2);
    assert.equal(existsSync(join(root, 'skills', 'pwned')), false);

    // Ancestor wipe prevention when repo root itself sits under a dir named like an owned entry (#1127 round 1, B1)
    const parentCase = join(outer, 'parent-case');
    mkdirSync(parentCase, { recursive: true });
    const nestedRoot = join(parentCase, 'skills');
    const srcRoot = fixture();
    try {
      // Rename/build a fixture directly at parent-case/skills
      mkdirSync(join(nestedRoot, 'skills', 'alpha'), { recursive: true });
      mkdirSync(join(nestedRoot, 'agents'), { recursive: true });
      writeFileSync(join(nestedRoot, 'package.json'), readFileSync(join(srcRoot, 'package.json')));
      writeFileSync(join(nestedRoot, 'LICENSE'), 'MIT\n');
      writeFileSync(join(nestedRoot, 'skills', '_registry.yml'), yaml.dump({
        total_skills: 1,
        domains: { general: { skills: [{ id: 'alpha', path: 'alpha/SKILL.md' }] } },
      }));
      writeFileSync(join(nestedRoot, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: d\n---\n\nBody.\n');
      writeFileSync(join(nestedRoot, 'agents', '_registry.yml'), yaml.dump({ total_agents: 0, agents: [] }));
      assert.equal(run(nestedRoot, ['--out', parentCase, '--agents', 'none'], { json: false }).status, 2);
      assert.equal(existsSync(join(nestedRoot, 'package.json')), true, 'ancestor --out must not wipe source root');
    } finally {
      rmTree(srcRoot);
    }

    // Dangling symlink --out fails cleanly with BuildError (exit 2, no stack trace) (#1127 round 1, B1)
    const danglingOut = join(outer, 'dangling-out');
    symlinkSync(join(outer, 'does-not-exist'), danglingOut);
    const danglingRes = run(root, ['--out', danglingOut], { json: false });
    assert.equal(danglingRes.status, 2);
    assert.match(danglingRes.stderr, /cannot build --|--out exists and is a symlink|cannot build —/);

    assert.equal(run(root, ['--out', root], { json: false }).status, 2);
    assert.equal(run(root, ['--out', join(root, 'skills', 'sub')], { json: false }).status, 2);
    assert.equal(run(root, ['--out', join(root, 'viz', 'sub')], { json: false }).status, 2);
    assert.equal(run(root, ['--out', foreignOut], { json: false }).status, 2);
    assert.equal(existsSync(join(foreignOut, 'keep-me.txt')), true, 'foreign file untouched');
    assert.equal(run(root, [], { json: false }).status, 2);
    assert.equal(run(root, ['--check', '--out', join(root, 'x')], { json: false }).status, 2);
    assert.equal(run(root, ['--check', '--set', 'curated', '--skills', 'alpha'], { json: false }).status, 2);
    assert.equal(run(root, ['--check', '--set', 'unknown'], { json: false }).status, 2);
    assert.equal(run(root, ['--check', '--skills', 'does-not-exist'], { json: false }).status, 2);
    assert.equal(run(root, ['--check', '--agents', 'does-not-exist'], { json: false }).status, 2);

    const badRoot = fixture({ totalSkills: 99 });
    try {
      assert.equal(run(badRoot, ['--check'], { json: false }).status, 2);
    } finally {
      rmTree(badRoot);
    }

    // Null YAML agents registry gives clean BuildError (exit 2, no TypeError) (#1127 round 1, N3)
    const nullRegRoot = fixture();
    try {
      writeFileSync(join(nullRegRoot, 'agents', '_registry.yml'), 'null\n');
      const nullRes = run(nullRegRoot, ['--check'], { json: false });
      assert.equal(nullRes.status, 2);
      assert.match(nullRes.stderr, /cannot build —/);
    } finally {
      rmTree(nullRegRoot);
    }
  } finally {
    rmTree(root);
    rmTree(outer);
  }
});
