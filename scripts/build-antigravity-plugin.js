#!/usr/bin/env node
/**
 * build-antigravity-plugin.js — build and self-gate a clean Antigravity CLI (`agy`) plugin bundle (#1127).
 *
 * Why a generated plugin bundle instead of dropping `.antigravity-plugin/plugin.json` at the repo root:
 *   1. `agy plugin install <dir>` copies the entire directory tree into `~/.gemini/config/plugins/<name>/`;
 *      running it on a raw checkout copies `viz/` (~1.8 GB), `tests/` (~139 MB), and `i18n/` (~52 MB).
 *   2. Raw `agents/*.md` declare Claude model tiers (`sonnet` / `opus`), which Antigravity rejects and skips
 *      (0/76 agents load); this builder translates agents via `cli/adapters/antigravity.js`.
 *   3. `skills/_template/` and `agents/_template.md` would be ingested as live customizations.
 *   4. Loading all 375 skills injects ~222 KB (~55.4K tokens) of skill metadata; the default `curated` preset
 *      ships the 28-skill curated set from `package.json`'s `pi.skills` (~4.2K tokens) plus all 76 translated
 *      agents (~3.2K tokens). `--set full` builds all 375 skills for users who want the entire library.
 *
 * Every build writes to a temporary directory first, runs every output gate on what was written, and copies
 * to `--out <dir>` only when every gate passes (zero findings).
 *
 * Usage:
 *   node scripts/build-antigravity-plugin.js --out <dir> [--set curated|full] [--skills id1,id2] [--agents all|none|id1,id2] [--root <dir>] [--json]
 *   node scripts/build-antigravity-plugin.js --check [--set curated|full] [--root <dir>] [--json]
 *
 * Exit codes: 0 clean, 1 gate finding(s), 2 usage error / invalid inputs / unexpected crash.
 */

import {
  readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, rmSync, existsSync,
  copyFileSync, cpSync, mkdtempSync, realpathSync,
} from 'node:fs';
import { resolve, dirname, join, basename, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { parseArgs, usageExit } from './lib/parse-args.js';
import { CEILING, countBodyBytes } from './check-skill-byte-ceiling.js';
import {
  ANTIGRAVITY_MODELS, ANTIGRAVITY_TOOL_MAP, mapAgentTools, mapAgentModel, renderAntigravityAgent,
} from '../cli/adapters/antigravity.js';

export const MANIFEST_FILENAME = 'plugin.json';
export const PLUGIN_NAME = 'agent-almanac';
export const LOGO_SOURCE = 'viz/public/logo.svg';
export const LOGO_REL = 'assets/logo.svg';
export const SOURCE_REPO = 'https://github.com/pjt222/agent-almanac';
export const SKILL_SETS = Object.freeze(['curated', 'full']);
export const SKILL_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
export const VALID_AGY_TOOLS = new Set(Object.values(ANTIGRAVITY_TOOL_MAP));

/** Root entries owned by this generator. Anything else at the plugin root is a finding. */
export const OWNED_ROOT_ENTRIES = Object.freeze([MANIFEST_FILENAME, 'LICENSE', 'README.md', 'assets', 'skills', 'agents']);

/** Repository directories that must never appear in an emitted plugin bundle. */
export const FORBIDDEN_DIRS = Object.freeze([
  'viz', 'tests', 'i18n', 'cli', 'scripts', 'node_modules', '.git', '.claude', '.claude-plugin',
]);

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..');

/** Could not build: inconsistent inputs, unsafe `--out`, or invalid options. Exit 2. */
export class BuildError extends Error {}

function within(child, parent) {
  return child === parent || child.startsWith(parent + sep);
}

/**
 * Resolve `targetPath` through symlinks, walking up to the nearest existing ancestor
 * when `targetPath` does not exist yet. Prevents symlinked-parent containment bypasses.
 */
function resolveRealOrAncestor(targetPath) {
  const abs = resolve(targetPath);
  const tail = [];
  let cur = abs;
  while (true) {
    try {
      const realBase = realpathSync(cur);
      return tail.length > 0 ? join(realBase, ...tail.reverse()) : realBase;
    } catch (err) {
      if (err.code !== 'ENOENT') throw new BuildError(`cannot resolve ${targetPath}: ${err.message}`);
      const parent = dirname(cur);
      if (parent === cur) return abs;
      tail.push(basename(cur));
      cur = parent;
    }
  }
}

function lstatOrNull(filePath) {
  try {
    return lstatSync(filePath);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new BuildError(`cannot stat ${filePath}: ${err.message}`);
  }
}

function readYaml(filePath) {
  try {
    return yaml.load(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new BuildError(`cannot read ${filePath}: ${err.message}`);
  }
}

function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new BuildError(`cannot read ${filePath}: ${err.message}`);
  }
}

function parseFrontmatter(text) {
  const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const match = withoutBom.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/);
  if (!match) return { fields: null, body: withoutBom };
  let fields;
  try {
    fields = yaml.load(match[1]);
  } catch (err) {
    return { fields: null, error: err.message, body: match[2] ?? '' };
  }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return { fields: null, error: 'frontmatter must be a YAML mapping', body: match[2] ?? '' };
  }
  return { fields, body: match[2] ?? '' };
}

function parseCsvIds(raw, label) {
  const ids = [];
  for (const part of String(raw).split(',')) {
    const id = part.trim();
    if (id === '') continue;
    if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) throw new BuildError(`${label} cannot be empty`);
  return ids;
}

function normalizeAuthor(author) {
  if (!author) return undefined;
  if (typeof author === 'string') {
    const trimmed = author.trim();
    if (!trimmed) return undefined;
    const urlStart = trimmed.indexOf('(https://');
    const urlEnd = urlStart !== -1 ? trimmed.indexOf(')', urlStart) : -1;
    const url = urlStart !== -1 && urlEnd !== -1 ? trimmed.slice(urlStart + 1, urlEnd) : undefined;
    const cutoffs = [trimmed.indexOf('<'), trimmed.indexOf('(')].filter((i) => i !== -1);
    const name = (cutoffs.length > 0 ? trimmed.slice(0, Math.min(...cutoffs)) : trimmed).trim();
    if (!name) return undefined;
    return url ? { name, url } : name;
  }
  if (typeof author === 'object' && typeof author.name === 'string' && author.name.trim()) {
    const out = { name: author.name.trim() };
    if (typeof author.url === 'string' && author.url.startsWith('https://')) out.url = author.url;
    return out;
  }
  return undefined;
}

function normalizeRepository(repo) {
  if (!repo) return SOURCE_REPO;
  const url = typeof repo === 'string' ? repo : repo.url;
  if (typeof url !== 'string' || !url.trim()) return SOURCE_REPO;
  return url.replace(/^git\+/, '').replace(/\.git$/, '');
}

/**
 * Load and validate repository registries and resolve the requested skill/agent sets.
 */
export function loadInputs(root, { set = 'curated', skills = null, agents = 'all' } = {}) {
  if (!SKILL_SETS.includes(set)) {
    throw new BuildError(`unknown --set "${set}"; expected one of: ${SKILL_SETS.join(', ')}`);
  }

  const pkgPath = join(root, 'package.json');
  const licensePath = join(root, 'LICENSE');
  const skillRegPath = join(root, 'skills', '_registry.yml');
  const agentRegPath = join(root, 'agents', '_registry.yml');

  if (!existsSync(pkgPath)) throw new BuildError(`missing ${pkgPath}`);
  if (!lstatOrNull(licensePath)) throw new BuildError(`missing ${licensePath}`);
  if (!existsSync(skillRegPath)) throw new BuildError(`missing ${skillRegPath}`);
  if (!existsSync(agentRegPath)) throw new BuildError(`missing ${agentRegPath}`);

  const pkg = readJson(pkgPath);
  if (typeof pkg?.version !== 'string' || !pkg.version.trim()) {
    throw new BuildError('package.json has no version');
  }

  // Skills registry
  const skillReg = readYaml(skillRegPath);
  const allSkillIds = [];
  const seenSkills = new Set();
  for (const domain of Object.values(skillReg?.domains ?? {})) {
    for (const entry of domain?.skills ?? []) {
      const id = entry?.id;
      if (typeof id !== 'string' || !SKILL_ID_RE.test(id)) {
        throw new BuildError(`invalid skill id in registry: ${JSON.stringify(id)}`);
      }
      if (seenSkills.has(id)) throw new BuildError(`duplicate skill id in registry: ${id}`);
      seenSkills.add(id);
      allSkillIds.push(id);
    }
  }
  if (allSkillIds.length === 0) throw new BuildError('skills/_registry.yml lists 0 skills');
  if (skillReg?.total_skills !== allSkillIds.length) {
    throw new BuildError(`skills/_registry.yml total_skills (${skillReg?.total_skills}) !== listed entries (${allSkillIds.length})`);
  }
  allSkillIds.sort();

  // Agents registry
  const agentReg = readYaml(agentRegPath);
  const allAgentIds = [];
  const seenAgents = new Set();
  for (const entry of agentReg?.agents ?? []) {
    const id = entry?.id;
    if (typeof id !== 'string' || !AGENT_ID_RE.test(id)) {
      throw new BuildError(`invalid agent id in registry: ${JSON.stringify(id)}`);
    }
    if (seenAgents.has(id)) throw new BuildError(`duplicate agent id in registry: ${id}`);
    seenAgents.add(id);
    allAgentIds.push(id);
  }
  if (agentReg?.total_agents !== allAgentIds.length) {
    throw new BuildError(`agents/_registry.yml total_agents (${agentReg?.total_agents}) !== listed entries (${allAgentIds.length})`);
  }
  allAgentIds.sort();

  // Resolve requested skills
  let skillIds;
  let preset = set;
  if (skills !== null) {
    preset = 'custom';
    skillIds = parseCsvIds(skills, '--skills').sort();
    for (const id of skillIds) {
      if (!seenSkills.has(id)) throw new BuildError(`unknown skill id in --skills: ${id}`);
    }
  } else if (set === 'curated') {
    const rawCurated = pkg?.pi?.skills;
    if (!Array.isArray(rawCurated) || rawCurated.length === 0) {
      throw new BuildError('package.json has no pi.skills array for --set curated');
    }
    const curated = [];
    for (const rel of rawCurated) {
      const match = typeof rel === 'string' ? rel.match(/^skills\/([a-z0-9][a-z0-9-]*)\/SKILL\.md$/) : null;
      if (!match) throw new BuildError(`invalid curated skill path in package.json pi.skills: ${JSON.stringify(rel)}`);
      const id = match[1];
      if (!seenSkills.has(id)) throw new BuildError(`curated skill "${id}" not found in skills/_registry.yml`);
      if (!curated.includes(id)) curated.push(id);
    }
    skillIds = curated.sort();
  } else {
    skillIds = [...allSkillIds];
  }

  for (const id of skillIds) {
    const skillMd = join(root, 'skills', id, 'SKILL.md');
    if (!lstatOrNull(skillMd)) throw new BuildError(`missing skill file: ${skillMd}`);
  }

  // Resolve requested agents
  let agentIds;
  if (agents === 'all') {
    agentIds = [...allAgentIds];
  } else if (agents === 'none') {
    agentIds = [];
  } else {
    agentIds = parseCsvIds(agents, '--agents').sort();
    for (const id of agentIds) {
      if (!seenAgents.has(id)) throw new BuildError(`unknown agent id in --agents: ${id}`);
    }
  }

  for (const id of agentIds) {
    const agentMd = join(root, 'agents', `${id}.md`);
    if (!lstatOrNull(agentMd)) throw new BuildError(`missing agent file: ${agentMd}`);
  }

  // Probe with lstat (not existsSync) so a dangling symlink at viz/public/logo.svg is caught by the symlink gate.
  const logoPath = join(root, LOGO_SOURCE);
  const logoPresent = lstatOrNull(logoPath) !== null;
  return {
    root,
    preset,
    version: pkg.version.trim(),
    license: typeof pkg.license === 'string' && pkg.license.trim() ? pkg.license.trim() : 'MIT',
    author: normalizeAuthor(pkg.author),
    repository: normalizeRepository(pkg.repository),
    homepage: typeof pkg.homepage === 'string' && pkg.homepage.startsWith('https://') ? pkg.homepage : 'https://agentskills.io',
    licensePath,
    logoPath: logoPresent ? logoPath : null,
    skillIds,
    agentIds,
    totalRegistrySkills: allSkillIds.length,
    totalRegistryAgents: allAgentIds.length,
  };
}

/** Refuse unsafe `--out` targets so a build can never overwrite repository sources or a foreign folder. */
export function assertOutDirSafe(outDir, root) {
  const absOut = resolve(outDir);
  const stat = lstatOrNull(absOut);
  if (stat) {
    if (stat.isSymbolicLink()) throw new BuildError(`--out exists and is a symlink: ${absOut}`);
    if (!stat.isDirectory()) throw new BuildError(`--out exists and is not a directory: ${absOut}`);
  }

  const realRoot = realpathSync(resolve(root));
  const realOut = resolveRealOrAncestor(absOut);

  if (within(realRoot, realOut)) {
    throw new BuildError(`refusing --out equal to or ancestor of repository root (${realRoot})`);
  }
  for (const guard of ['skills', 'agents', 'cli', 'scripts', 'viz', '.git']) {
    const guarded = join(realRoot, guard);
    if (within(realOut, guarded)) {
      throw new BuildError(`refusing --out inside repository ${guard}/ (${absOut})`);
    }
  }

  if (stat) {
    const allowed = new Set([...OWNED_ROOT_ENTRIES, '.git']);
    const foreign = readdirSync(absOut).filter((name) => !allowed.has(name));
    if (foreign.length > 0) {
      throw new BuildError(`--out ${absOut} contains non-plugin entries: ${foreign.sort().join(', ')}`);
    }
  }
}

function prepareOutDir(outDir) {
  mkdirSync(outDir, { recursive: true });
  for (const name of OWNED_ROOT_ENTRIES) {
    rmSync(join(outDir, name), { recursive: true, force: true });
  }
}

function copyTreeNoSymlinks(srcDir, dstDir, relBase, findings) {
  const rootStat = lstatSync(srcDir);
  if (rootStat.isSymbolicLink()) {
    findings.push({ gate: 'symlink', path: relBase, detail: 'source is a symlink' });
    return;
  }
  mkdirSync(dstDir, { recursive: true });
  for (const name of readdirSync(srcDir).sort()) {
    const src = join(srcDir, name);
    const dst = join(dstDir, name);
    const rel = `${relBase}/${name}`;
    const st = lstatSync(src);
    if (st.isSymbolicLink()) {
      findings.push({ gate: 'symlink', path: rel, detail: 'symlink inside skill tree' });
      continue;
    }
    if (st.isDirectory()) {
      if (name.startsWith('_') || name.startsWith('.')) {
        findings.push({ gate: 'no-templates', path: rel, detail: 'hidden or underscore-prefixed directory inside skill tree' });
        continue;
      }
      copyTreeNoSymlinks(src, dst, rel, findings);
    } else if (st.isFile()) {
      if (name.startsWith('.')) {
        findings.push({ gate: 'no-templates', path: rel, detail: 'hidden dot-file inside skill tree' });
        continue;
      }
      copyFileSync(src, dst);
    } else {
      findings.push({ gate: 'skill-shape', path: rel, detail: 'non-regular file inside skill tree' });
    }
  }
}

function buildManifest(inputs) {
  const skillWord = inputs.skillIds.length === 1 ? 'skill' : 'skills';
  const agentWord = inputs.agentIds.length === 1 ? 'agent' : 'agents';
  const presetLabel = inputs.preset === 'curated'
    ? `curated ${inputs.skillIds.length} of ${inputs.totalRegistrySkills} ${skillWord}`
    : `${inputs.skillIds.length} ${skillWord}`;
  const manifest = {
    name: PLUGIN_NAME,
    version: inputs.version,
    description: `Agent Almanac plugin for Antigravity CLI (${presetLabel}, ${inputs.agentIds.length} ${agentWord}).`,
  };
  if (inputs.author) manifest.author = inputs.author;
  manifest.repository = inputs.repository;
  manifest.homepage = inputs.homepage;
  manifest.license = inputs.license;
  if (inputs.logoPath) manifest.logo = LOGO_REL;
  return manifest;
}

function buildReadme(inputs) {
  return [
    `# Agent Almanac — Antigravity CLI Plugin (${inputs.preset})`,
    '',
    `Generated from [${SOURCE_REPO}](${SOURCE_REPO}) by \`scripts/build-antigravity-plugin.js\`. Do not edit by hand.`,
    '',
    `- **Version:** \`${inputs.version}\``,
    `- **Preset:** \`${inputs.preset}\``,
    `- **Skills:** ${inputs.skillIds.length} (of ${inputs.totalRegistrySkills} in the full catalog)`,
    `- **Agents:** ${inputs.agentIds.length} (translated for Antigravity CLI: YAML-sequence \`tools:\`, Claude \`model:\` tiers omitted)`,
    '',
    '## Install',
    '',
    '```bash',
    'agy plugin validate . --strict',
    'agy plugin install .',
    'agy plugin list',
    'agy agent',
    '```',
    '',
    'For selective per-project or global skill installs beyond this bundle, use the CLI adapter:',
    '',
    '```bash',
    'agent-almanac install <skill-id> -f antigravity',
    '```',
    '',
  ].join('\n');
}

/**
 * Emit the Antigravity CLI plugin bundle into `destDir`.
 * Returns any findings encountered while copying/generating.
 */
export function emit(inputs, destDir) {
  const findings = [];
  mkdirSync(destDir, { recursive: true });

  // LICENSE
  const licStat = lstatSync(inputs.licensePath);
  if (licStat.isSymbolicLink()) {
    findings.push({ gate: 'symlink', path: 'LICENSE', detail: 'LICENSE is a symlink' });
  } else if (!licStat.isFile()) {
    findings.push({ gate: 'root-set', path: 'LICENSE', detail: 'LICENSE is not a regular file' });
  } else {
    copyFileSync(inputs.licensePath, join(destDir, 'LICENSE'));
  }

  // Optional logo
  if (inputs.logoPath) {
    const logoStat = lstatSync(inputs.logoPath);
    if (logoStat.isSymbolicLink()) {
      findings.push({ gate: 'symlink', path: LOGO_REL, detail: 'logo source is a symlink' });
    } else if (!logoStat.isFile()) {
      findings.push({ gate: 'manifest', path: LOGO_REL, detail: 'logo source is not a regular file' });
    } else {
      mkdirSync(join(destDir, 'assets'), { recursive: true });
      copyFileSync(inputs.logoPath, join(destDir, LOGO_REL));
    }
  }

  // Skills
  mkdirSync(join(destDir, 'skills'), { recursive: true });
  for (const id of inputs.skillIds) {
    copyTreeNoSymlinks(join(inputs.root, 'skills', id), join(destDir, 'skills', id), `skills/${id}`, findings);
  }

  // Agents (translated via cli/adapters/antigravity.js)
  if (inputs.agentIds.length > 0) {
    mkdirSync(join(destDir, 'agents'), { recursive: true });
    for (const id of inputs.agentIds) {
      const srcPath = join(inputs.root, 'agents', `${id}.md`);
      if (lstatSync(srcPath).isSymbolicLink()) {
        findings.push({ gate: 'symlink', path: `agents/${id}.md`, detail: 'agent source is a symlink' });
        continue;
      }
      const raw = readFileSync(srcPath, 'utf8');
      const { fields, body, error } = parseFrontmatter(raw);
      if (error || !fields) {
        findings.push({ gate: 'agent-schema', path: `agents/${id}.md`, detail: error ?? 'missing frontmatter' });
        continue;
      }
      const { mapped } = mapAgentTools(fields.tools);
      if (mapped.length === 0) {
        findings.push({ gate: 'agent-schema', path: `agents/${id}.md`, detail: 'agent has no Antigravity built-in tools' });
        continue;
      }
      const { mapped: model } = mapAgentModel(fields.model);
      const description = String(fields.description ?? '').trim();
      if (!description) {
        findings.push({ gate: 'agent-schema', path: `agents/${id}.md`, detail: 'agent has no description' });
        continue;
      }
      const rendered = renderAntigravityAgent({ id, description, tools: mapped, model, body });
      writeFileSync(join(destDir, 'agents', `${id}.md`), rendered, 'utf8');
    }
  }

  writeFileSync(join(destDir, MANIFEST_FILENAME), `${JSON.stringify(buildManifest(inputs), null, 2)}\n`, 'utf8');
  writeFileSync(join(destDir, 'README.md'), buildReadme(inputs), 'utf8');
  return findings;
}

/**
 * Re-read and gate every file emitted in `dir`.
 * Checks root-set, symlinks, templates/hidden entries, skill shape & 24 KB byte cap,
 * agent schema (YAML array of Antigravity built-in tools + valid/omitted model),
 * manifest fields, and exact skill/agent ID set counts.
 */
export function checkOutput(dir, inputs) {
  const findings = [];
  let pathsWalked = 0;
  let filesScanned = 0;
  let skillMetadataChars = 0;
  let agentMetadataChars = 0;
  let maxSkillBodyBytes = 0;

  // 1. Root set & forbidden directories
  const rootEntries = readdirSync(dir).sort();
  const allowedRoot = new Set([MANIFEST_FILENAME, 'LICENSE', 'README.md', 'skills']);
  if (inputs.logoPath) allowedRoot.add('assets');
  if (inputs.agentIds.length > 0) allowedRoot.add('agents');

  for (const name of rootEntries) {
    if (FORBIDDEN_DIRS.includes(name)) {
      findings.push({ gate: 'root-set', path: name, detail: 'forbidden repository directory present in plugin bundle' });
    } else if (!allowedRoot.has(name)) {
      findings.push({ gate: 'root-set', path: name, detail: 'unexpected top-level entry in plugin bundle' });
    }
  }
  for (const required of allowedRoot) {
    if (!rootEntries.includes(required)) {
      findings.push({ gate: 'root-set', path: required, detail: 'required top-level entry missing from plugin bundle' });
    }
  }

  // 2. Recursive walk: symlinks, hidden/template entries, and total files (single authoritative pass for no-templates)
  function walk(curr, relPrefix) {
    for (const name of readdirSync(curr).sort()) {
      const full = join(curr, name);
      const rel = relPrefix ? `${relPrefix}/${name}` : name;
      pathsWalked++;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) {
        findings.push({ gate: 'symlink', path: rel, detail: 'emitted tree must not contain symlinks' });
        continue;
      }
      const inSkills = relPrefix === 'skills' || relPrefix.startsWith('skills/');
      const inAgents = relPrefix === 'agents' || relPrefix.startsWith('agents/');
      if (st.isDirectory()) {
        if ((inSkills || inAgents) && (name.startsWith('_') || name.startsWith('.'))) {
          findings.push({ gate: 'no-templates', path: rel, detail: 'template or hidden directory must not appear in plugin' });
        }
        walk(full, rel);
      } else if (st.isFile()) {
        filesScanned++;
        if (inAgents && (name.startsWith('_') || name.startsWith('.'))) {
          findings.push({ gate: 'no-templates', path: rel, detail: 'template or hidden file must not appear in agents/' });
        } else if (inSkills && name.startsWith('.')) {
          findings.push({ gate: 'no-templates', path: rel, detail: 'hidden dot-file must not appear in skills/' });
        }
      }
    }
  }
  walk(dir, '');

  // 3. Skills: shape, frontmatter, 24 KB body ceiling, no nested SKILL.md
  const skillsDir = join(dir, 'skills');
  const emittedSkills = existsSync(skillsDir) ? readdirSync(skillsDir).sort() : [];
  for (const id of emittedSkills) {
    if (id.startsWith('_') || id.startsWith('.')) continue; // already reported by walk()
    const skillDir = join(skillsDir, id);
    if (!lstatSync(skillDir).isDirectory()) {
      findings.push({ gate: 'skill-shape', path: `skills/${id}`, detail: 'entry under skills/ must be a directory' });
      continue;
    }
    const skillMd = join(skillDir, 'SKILL.md');
    if (!existsSync(skillMd) || !lstatSync(skillMd).isFile()) {
      findings.push({ gate: 'skill-shape', path: `skills/${id}/SKILL.md`, detail: 'missing SKILL.md' });
      continue;
    }
    const text = readFileSync(skillMd, 'utf8');
    const { fields, error } = parseFrontmatter(text);
    if (error || !fields) {
      findings.push({ gate: 'skill-shape', path: `skills/${id}/SKILL.md`, detail: error ?? 'missing frontmatter' });
    } else {
      if (fields.name !== id) {
        findings.push({ gate: 'skill-shape', path: `skills/${id}/SKILL.md`, detail: `frontmatter name "${fields.name}" does not match folder "${id}"` });
      }
      if (typeof fields.description !== 'string' || !fields.description.trim()) {
        findings.push({ gate: 'skill-shape', path: `skills/${id}/SKILL.md`, detail: 'missing or empty description' });
      } else {
        skillMetadataChars += `${fields.name} (~/.gemini/config/plugins/${PLUGIN_NAME}/skills/${id}/SKILL.md): ${fields.description.trim()}\n`.length;
      }
    }
    const bodyBytes = countBodyBytes(text);
    if (bodyBytes > maxSkillBodyBytes) maxSkillBodyBytes = bodyBytes;
    if (bodyBytes > CEILING) {
      findings.push({ gate: 'byte-ceiling', path: `skills/${id}/SKILL.md`, detail: `body is ${bodyBytes} UTF-8 bytes (ceiling ${CEILING})` });
    }
    function checkNestedSkillMd(sub, relSub) {
      for (const entry of readdirSync(sub).sort()) {
        const full = join(sub, entry);
        const rel = `${relSub}/${entry}`;
        const st = lstatSync(full);
        if (st.isDirectory()) checkNestedSkillMd(full, rel);
        else if (entry === 'SKILL.md') {
          findings.push({ gate: 'skill-shape', path: rel, detail: 'nested SKILL.md inside skill support directory' });
        }
      }
    }
    for (const entry of readdirSync(skillDir).sort()) {
      const full = join(skillDir, entry);
      if (lstatSync(full).isDirectory()) checkNestedSkillMd(full, `skills/${id}/${entry}`);
    }
  }

  // 4. Agents: regular file, YAML sequence of valid Antigravity tools, valid/omitted model, name & description
  const agentsDir = join(dir, 'agents');
  const emittedAgents = existsSync(agentsDir) ? readdirSync(agentsDir).sort() : [];
  for (const file of emittedAgents) {
    if (file.startsWith('_') || file.startsWith('.')) continue; // already reported by walk()
    const full = join(agentsDir, file);
    if (!lstatSync(full).isFile()) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: 'entry in agents/ must be a regular file' });
      continue;
    }
    if (!file.endsWith('.md')) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: 'non-markdown entry in agents/' });
      continue;
    }
    const id = file.slice(0, -3);
    const text = readFileSync(full, 'utf8');
    const { fields, error } = parseFrontmatter(text);
    if (error || !fields) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: error ?? 'missing frontmatter' });
      continue;
    }
    if (fields.name !== id) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: `frontmatter name "${fields.name}" does not match filename "${id}"` });
    }
    if (typeof fields.description !== 'string' || !fields.description.trim()) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: 'missing or empty description' });
    } else {
      agentMetadataChars += `${fields.name}: ${fields.description.trim()}\n`.length;
    }
    if (!Array.isArray(fields.tools) || fields.tools.length === 0) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: 'tools must be a non-empty YAML string array' });
    } else {
      const badTools = fields.tools.filter((t) => typeof t !== 'string' || !VALID_AGY_TOOLS.has(t));
      if (badTools.length > 0) {
        findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: `unrecognized Antigravity tool(s): ${badTools.join(', ')}` });
      }
    }
    if (fields.model !== undefined && !ANTIGRAVITY_MODELS.includes(fields.model)) {
      findings.push({ gate: 'agent-schema', path: `agents/${file}`, detail: `invalid Antigravity model tier "${fields.model}"` });
    }
  }

  // 5. Manifest re-parsed from disk
  const manifestPath = join(dir, MANIFEST_FILENAME);
  if (existsSync(manifestPath)) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: `invalid JSON: ${err.message}` });
    }
    if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
      if (manifest.name !== PLUGIN_NAME) {
        findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: `name "${manifest.name}" !== "${PLUGIN_NAME}"` });
      }
      if (manifest.version !== inputs.version) {
        findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: `version "${manifest.version}" !== "${inputs.version}"` });
      }
      if (typeof manifest.description !== 'string' || !manifest.description.trim()) {
        findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: 'missing description' });
      }
      if (manifest.license !== inputs.license) {
        findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: `license "${manifest.license}" !== "${inputs.license}"` });
      }
      if (inputs.logoPath && manifest.logo !== LOGO_REL) {
        findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: `expected logo "${LOGO_REL}", got ${JSON.stringify(manifest.logo)}` });
      }
      if (manifest.logo) {
        const logoFile = resolve(dir, manifest.logo);
        if (!within(logoFile, resolve(dir)) || !existsSync(logoFile) || !lstatSync(logoFile).isFile()) {
          findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: `logo "${manifest.logo}" missing inside plugin` });
        }
      }
    } else if (manifest !== undefined) {
      findings.push({ gate: 'manifest', path: MANIFEST_FILENAME, detail: 'manifest must be a JSON object' });
    }
  }

  // 6. Exact ID set equality (both directions) & anti-vacuity
  const expectedSkillSet = new Set(inputs.skillIds);
  const emittedSkillSet = new Set(emittedSkills);
  const missingSkills = inputs.skillIds.filter((id) => !emittedSkillSet.has(id));
  const extraSkills = emittedSkills.filter((id) => !expectedSkillSet.has(id));
  if (inputs.skillIds.length === 0 || missingSkills.length > 0 || extraSkills.length > 0) {
    findings.push({
      gate: 'counts',
      path: 'skills',
      detail: `skill set mismatch (expected ${inputs.skillIds.length}, emitted ${emittedSkills.length}${missingSkills.length ? `; missing: ${missingSkills.join(', ')}` : ''}${extraSkills.length ? `; unexpected: ${extraSkills.join(', ')}` : ''})`,
    });
  }

  const expectedAgentFiles = inputs.agentIds.map((id) => `${id}.md`);
  const expectedAgentSet = new Set(expectedAgentFiles);
  const emittedAgentSet = new Set(emittedAgents);
  const missingAgents = expectedAgentFiles.filter((f) => !emittedAgentSet.has(f));
  const extraAgents = emittedAgents.filter((f) => !expectedAgentSet.has(f));
  if (missingAgents.length > 0 || extraAgents.length > 0) {
    findings.push({
      gate: 'counts',
      path: 'agents',
      detail: `agent set mismatch (expected ${expectedAgentFiles.length}, emitted ${emittedAgents.length}${missingAgents.length ? `; missing: ${missingAgents.join(', ')}` : ''}${extraAgents.length ? `; unexpected: ${extraAgents.join(', ')}` : ''})`,
    });
  }
  if (filesScanned === 0) {
    findings.push({ gate: 'counts', path: '.', detail: 'vacuous scan: 0 files scanned' });
  }

  return {
    findings,
    measured: {
      pathsWalked,
      filesScanned,
      maxSkillBodyBytes,
      skillMetadataChars,
      skillMetadataTokensApprox: Math.ceil(skillMetadataChars / 4),
      agentMetadataChars,
      agentMetadataTokensApprox: Math.ceil(agentMetadataChars / 4),
    },
  };
}

/**
 * Build into a temp dir, run every output gate, and copy into `outDir` only if clean.
 */
export function build({ root, outDir = null, set = 'curated', skills = null, agents = 'all' }) {
  const inputs = loadInputs(root, { set, skills, agents });
  if (outDir) assertOutDirSafe(outDir, root);
  const tempDir = mkdtempSync(join(tmpdir(), 'antigravity-plugin-'));
  try {
    const copyFindings = emit(inputs, tempDir);
    const { findings: gateFindings, measured } = checkOutput(tempDir, inputs);
    const findings = [...copyFindings, ...gateFindings];
    let written = false;
    if (outDir && findings.length === 0) {
      prepareOutDir(outDir);
      cpSync(tempDir, outDir, { recursive: true });
      written = true;
    }
    return {
      root,
      out: outDir,
      written,
      preset: inputs.preset,
      version: inputs.version,
      skills: inputs.skillIds.length,
      agents: inputs.agentIds.length,
      measured,
      findings,
      ok: findings.length === 0,
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function main(argv) {
  const spec = {
    bool: ['--check', '--json', '--help'],
    value: ['--out', '--set', '--skills', '--agents', '--root'],
  };
  const args = parseArgs(argv, spec, usageExit(spec));
  if (args.help) {
    console.log('Usage: node scripts/build-antigravity-plugin.js (--out <dir> | --check) [--set curated|full] [--skills id1,id2] [--agents all|none|id1,id2] [--root <dir>] [--json]');
    return 0;
  }
  if (!!args.out === !!args.check) {
    console.error('exactly one of --out <dir> or --check is required');
    return 2;
  }
  if (args.set && args.skills) {
    console.error('--set and --skills cannot be used together');
    return 2;
  }

  const root = resolve(args.root ?? DEFAULT_ROOT);
  const agents = args.agents ?? 'all';

  try {
    if (args.check && !args.set && !args.skills) {
      const results = SKILL_SETS.map((preset) => build({ root, set: preset, agents }));
      const allFindings = results.flatMap((r) => r.findings.map((f) => ({ preset: r.preset, ...f })));
      const ok = results.every((r) => r.ok);
      if (args.json) {
        console.log(JSON.stringify({ ok, presets: results, findings: allFindings }, null, 2));
      } else {
        for (const r of results) {
          console.log(`antigravity plugin [${r.preset}] ${r.version}: ${r.skills} skills (~${r.measured.skillMetadataTokensApprox} tok), ${r.agents} agents (~${r.measured.agentMetadataTokensApprox} tok), max body ${r.measured.maxSkillBodyBytes} B; ${r.measured.filesScanned} files scanned`);
          for (const f of r.findings) console.log(`  [${f.gate}] ${f.path}: ${f.detail}`);
        }
        console.log(ok ? 'OK: every gate passed (curated + full)' : `FAIL: ${allFindings.length} finding(s)`);
      }
      return ok ? 0 : 1;
    }

    const summary = build({
      root,
      outDir: args.out ? resolve(args.out) : null,
      set: args.set ?? 'curated',
      skills: args.skills ?? null,
      agents,
    });
    if (args.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      const where = summary.out
        ? (summary.written ? `written to ${summary.out}` : `NOT written to ${summary.out} (red build)`)
        : 'built in a temp dir';
      console.log(`antigravity plugin [${summary.preset}] ${summary.version}: ${summary.skills} skills (~${summary.measured.skillMetadataTokensApprox} tok), ${summary.agents} agents (~${summary.measured.agentMetadataTokensApprox} tok), ${where}; max body ${summary.measured.maxSkillBodyBytes} B, ${summary.measured.filesScanned} files scanned`);
      for (const f of summary.findings) console.log(`  [${f.gate}] ${f.path}: ${f.detail}`);
      console.log(summary.ok ? 'OK: every gate passed' : `FAIL: ${summary.findings.length} finding(s)`);
    }
    return summary.ok ? 0 : 1;
  } catch (err) {
    if (err instanceof BuildError) {
      console.error(`build-antigravity-plugin: cannot build — ${err.message}`);
    } else {
      console.error(`build-antigravity-plugin: unexpected failure — ${err?.stack ?? err}`);
    }
    return 2;
  }
}

const invokedAs = process.argv[1] ? realpathSync(process.argv[1]) : null;
if (invokedAs && invokedAs === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
