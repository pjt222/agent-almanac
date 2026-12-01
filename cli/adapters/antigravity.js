/**
 * antigravity.js — Antigravity CLI (`agy`) adapter (#1129).
 *
 * Skills: `<project>/.agents/skills/<id>/` (project) and
 * `~/.gemini/config/skills/<id>/` (global). Per `agy 1.5.20`'s bundled
 * `agy-customizations` docs (`SKILL.md`, `docs/skills.md`) and `agy changelog`
 * (1.5.16), Antigravity CLI discovers workspace skills in `.agents/skills/`
 * (the same folder the universal adapter targets) and global customizations
 * under `~/.gemini/config/` (and `~/.agents/skills/`, with `~/.gemini` taking
 * precedence on collisions).
 *
 * Agents: `~/.gemini/config/agents/<id>.md`, global only. Measured with
 * `agy 1.5.20`: `agy agent` discovers `~/.gemini/config/agents/*.md` and
 * `~/.gemini/agents/*.md` (never project `.agents/agents/`), rejects Claude
 * model tiers (`haiku`, `sonnet`, `opus`), and requires `tools:` to be a YAML
 * sequence (`[]string`), rejecting comma-separated strings. Because every
 * almanac agent declares `sonnet` or `opus`, agent files are generated rather
 * than linked: Claude tool names are mapped to Antigravity built-ins
 * (ANTIGRAVITY_TOOL_MAP), tools with no built-in are dropped and named, and
 * non-Antigravity model tiers are omitted so the agent inherits the session's
 * model (valid Antigravity tiers `inherit`, `flash_lite`, `flash`, `pro` are
 * preserved). Generated agents are owned through placement.js's sidecar marker
 * and removed or replaced only while unedited; a symlink at the path is never
 * removed or replaced.
 *
 * Detection: `AntigravityAdapter` is not added to `cli/lib/detector.js`
 * because project skills share `<project>/.agents/skills/` with `universal`,
 * which is always detected; auto-detecting both would collide on every default
 * install, uninstall, and audit. Reach this adapter with `-f antigravity`.
 */

import { existsSync, readdirSync, readFileSync, readlinkSync } from 'fs';
import { resolve } from 'path';
import { homedir } from 'os';
import * as yaml from 'js-yaml';
import { FrameworkAdapter, childPath } from './base.js';
import {
  FOREIGN_NOTE, classify, describeEntry, installAt, isInternalName, placeCopy, readOwnedMarker, readPackageIdentity, removeEntry,
} from '../lib/placement.js';

/**
 * Claude Code tool names, as almanac agents declare them, and the Antigravity
 * CLI built-in tool each maps to (`agy 1.5.20`). A tool not listed here has no
 * 1:1 built-in name and is dropped.
 */
export const ANTIGRAVITY_TOOL_MAP = Object.freeze({
  Read: 'read_file',
  Write: 'write_file',
  Edit: 'edit_file',
  Bash: 'run_command',
  WebSearch: 'search_web',
});

/** Model tiers accepted by `agy 1.5.20` (`agy agent` and `agy plugin validate`). */
export const ANTIGRAVITY_MODELS = Object.freeze(['inherit', 'flash_lite', 'flash', 'pro']);

const LINK_KEPT_NOTE = `a link is here, which agent-almanac never removes or replaces in Antigravity's agents folder; ${FOREIGN_NOTE}`;

/**
 * An almanac agent's tools, mapped to Antigravity's built-ins, and those with
 * no built-in equivalent. Order and duplicates follow the source; the result
 * never names a tool the source did not grant.
 * @param {string[]|string|undefined} tools
 * @returns {{ mapped: string[], dropped: string[] }}
 */
export function mapAgentTools(tools) {
  const list = Array.isArray(tools) ? tools : (typeof tools === 'string' ? tools.split(',') : []);
  const mapped = [];
  const dropped = [];
  for (const raw of list) {
    if (raw == null) continue;
    const name = String(raw).trim();
    if (name === '') continue;
    const agyName = Object.hasOwn(ANTIGRAVITY_TOOL_MAP, name) ? ANTIGRAVITY_TOOL_MAP[name] : null;
    if (agyName) {
      if (!mapped.includes(agyName)) mapped.push(agyName);
    } else if (!dropped.includes(name)) {
      dropped.push(name);
    }
  }
  return { mapped, dropped };
}

/**
 * Validate or omit an agent's model tier for Antigravity CLI. Valid Antigravity
 * tiers (`inherit`, `flash_lite`, `flash`, `pro`) are preserved; Claude tiers
 * (`haiku`, `sonnet`, `opus`) and other values are dropped so the agent
 * inherits the active session's model.
 * @param {string|undefined|null} model
 * @returns {{ mapped: string|null, dropped: string|null }}
 */
export function mapAgentModel(model) {
  if (model === undefined || model === null) return { mapped: null, dropped: null };
  const value = String(model).trim();
  if (value === '') return { mapped: null, dropped: null };
  if (ANTIGRAVITY_MODELS.includes(value)) return { mapped: value, dropped: null };
  return { mapped: null, dropped: value };
}

/** An agent definition split into its frontmatter fields and its body. */
function readAgentSource(sourcePath) {
  const text = readFileSync(sourcePath, 'utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { fields: {}, body: text };
  const fields = yaml.load(match[1]);
  return { fields: fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : {}, body: match[2] };
}

/**
 * Render an Antigravity CLI agent markdown file: `name`, `description`,
 * `tools` as a YAML sequence (`[]string`), optional valid `model`, and the
 * agent's markdown body.
 * @param {{ id: string, description: string, tools: string[], model?: string|null, body: string }} agent
 */
export function renderAntigravityAgent({ id, description, tools, model = null, body }) {
  const fm = { name: id, description, tools };
  if (model) fm.model = model;
  const frontmatter = yaml.dump(fm, { lineWidth: -1 });
  return `---\n${frontmatter}---\n${body.startsWith('\n') ? '' : '\n'}${body}`;
}

export class AntigravityAdapter extends FrameworkAdapter {
  static id = 'antigravity';
  static displayName = 'Antigravity CLI';
  static strategy = 'symlink';
  static contentTypes = ['skill', 'agent'];
  /**
   * @type {Record<string, string[]>} #607: _targetBase() branches on scope for
   *   skills; agents always go to ~/.gemini/config/agents/.
   */
  static scopes = { skill: ['project', 'global'], agent: ['global'] };

  async detect(projectDir) {
    return existsSync(resolve(homedir(), '.gemini/antigravity-cli'))
      || existsSync(resolve(projectDir, '.agent'));
  }

  _targetBase(projectDir, scope) {
    return scope === 'global'
      ? resolve(homedir(), '.gemini/config/skills')
      : resolve(projectDir, '.agents/skills');
  }

  _agentsBase() {
    return resolve(homedir(), '.gemini/config/agents');
  }

  async install(item, projectDir, scope, options = {}) {
    if (item.type === 'agent') return this._installAgent(item, options);
    if (item.type !== 'skill') {
      return { action: 'skipped', path: '', details: 'Antigravity CLI adapter supports skills and agents' };
    }

    const targetBase = this._targetBase(projectDir, scope);
    const targetPath = childPath(targetBase, item.id);

    if (options.dryRun) {
      return { action: 'created', path: targetPath, details: 'dry-run' };
    }

    // A link is relative for project scope, absolute for global.
    return installAt({
      base: targetBase, name: item.id, item, options, relativeLink: scope !== 'global',
      source: item.sourceDir || resolve(options.almanacRoot, 'skills', item.id),
    });
  }

  async _installAgent(item, options) {
    const base = this._agentsBase();
    const name = `${item.id}.md`;
    const targetPath = childPath(base, name);

    // Deterministic refusals run before dryRun so a dry run predicts them.
    if (classify(targetPath).kind === 'link') {
      return { action: 'skipped', path: targetPath, reason: 'foreign', note: LINK_KEPT_NOTE };
    }

    const source = item.sourcePath || resolve(options.almanacRoot, 'agents', name);
    const { fields, body } = readAgentSource(source);
    const { mapped, dropped } = mapAgentTools(fields.tools ?? item.tools);
    if (mapped.length === 0) {
      return {
        action: 'skipped', path: targetPath, details: 'no Antigravity tools',
        note: `none of its tools has an Antigravity built-in (${dropped.length > 0 ? dropped.join(', ') : 'it declares none'}); not installed`,
      };
    }

    if (options.dryRun) {
      return { action: 'created', path: targetPath, details: 'dry-run' };
    }

    const { mapped: mappedModel, dropped: droppedModel } = mapAgentModel(fields.model ?? item.model);
    const description = String(fields.description ?? item.description ?? item.id).trim() || item.id;
    const content = renderAntigravityAgent({ id: item.id, description, tools: mapped, model: mappedModel, body });
    const copyFrom = options.copyFrom ?? readPackageIdentity(options.almanacRoot);
    const result = placeCopy({
      base, name, source, content, almanacRoot: options.almanacRoot, copyFrom, item, force: options.force,
    });
    if (result.action !== 'created') {
      if (options.placement !== 'copy' && (result.reason === 'already-copied' || result.reason === 'other-version')) {
        const marker = readOwnedMarker(targetPath);
        const from = marker ? ` from ${marker.package.name} ${marker.package.version}` : '';
        return { ...result, note: `already generated${from}; run the same install with \`--force\` to regenerate it from the current source if it is unedited` };
      }
      return result;
    }

    const notes = [];
    if (droppedModel) notes.push(`model "${droppedModel}" omitted (inherits session model)`);
    if (dropped.length > 0) notes.push(`tools with no Antigravity built-in were dropped: ${dropped.join(', ')}`);
    if (result.note) notes.push(result.note);
    return notes.length > 0
      ? { ...result, details: 'generated', note: notes.join('; ') }
      : { ...result, details: 'generated' };
  }

  async uninstall(item, projectDir, scope, options = {}) {
    if (item.type === 'agent') {
      const base = this._agentsBase();
      const name = `${item.id}.md`;
      const targetPath = childPath(base, name);
      if (classify(targetPath).kind === 'link') {
        return { action: 'skipped', path: targetPath, reason: 'foreign', note: LINK_KEPT_NOTE };
      }
      return removeEntry(base, name, { dryRun: options.dryRun });
    }
    if (item.type !== 'skill') {
      return { action: 'skipped', path: '', details: 'Antigravity CLI adapter supports skills and agents' };
    }
    return removeEntry(this._targetBase(projectDir, scope), item.id, { dryRun: options.dryRun });
  }

  async listInstalled(projectDir, scope) {
    const items = [];
    const targetBase = this._targetBase(projectDir, scope);

    if (existsSync(targetBase)) {
      for (const name of readdirSync(targetBase).filter((entry) => !isInternalName(entry))) {
        const fullPath = resolve(targetBase, name);
        const { kind, fields } = describeEntry(fullPath);
        let target = null;
        if (kind === 'link') {
          try { target = readlinkSync(fullPath); } catch { /* removed since it was listed */ }
        }
        items.push({ id: name, type: 'skill', path: fullPath, isSymlink: kind === 'link', target, ...fields });
      }
    }

    // Agents are global only, so they are listed at every scope (mirroring pi.js
    // and vibe.js). Only files generated by this CLI (or carrying an unreadable
    // sidecar marker, so audit reports it) are listed.
    const agentsBase = this._agentsBase();
    if (existsSync(agentsBase)) {
      for (const name of readdirSync(agentsBase).filter((entry) => entry.endsWith('.md') && !isInternalName(entry))) {
        const fullPath = resolve(agentsBase, name);
        const { kind, fields } = describeEntry(fullPath);
        if (kind !== 'copy' && !fields.markerUnreadable) continue;
        items.push({ id: name.slice(0, -'.md'.length), type: 'agent', path: fullPath, isSymlink: false, target: null, ...fields });
      }
    }
    return items;
  }

  async audit(projectDir, scope, listed) {
    const installed = listed ?? await this.listInstalled(projectDir, scope);
    const result = {
      framework: AntigravityAdapter.displayName,
      ok: [],
      warnings: [],
      errors: [],
    };

    const skills = installed.filter((i) => i.type === 'skill');
    const agents = installed.filter((i) => i.type === 'agent' && !i.markerUnreadable);
    const broken = skills.filter((i) => i.broken);
    const valid = skills.filter((i) => !i.broken);

    if (valid.length > 0) {
      result.ok.push(`${valid.length} skills installed in ${this._targetBase(projectDir, scope)}`);
    }
    if (agents.length > 0) {
      result.ok.push(`${agents.length} agents installed`);
    }
    if (broken.length > 0) {
      result.errors.push(`${broken.length} broken symlinks: ${broken.map((b) => b.id).join(', ')}`);
    }
    if (installed.length === 0) {
      result.warnings.push(`No skills installed in ${this._targetBase(projectDir, scope)}`);
    }

    return result;
  }
}
