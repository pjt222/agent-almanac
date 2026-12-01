/**
 * detector.js — Auto-detect agentic frameworks in a project directory.
 *
 * Scans for framework-specific markers (directories, config files) and returns
 * a list of detected frameworks with their adapter ids.
 */

import { existsSync } from 'fs';
import { resolve } from 'path';
import { homedir } from 'os';
import { resolveHermesHome } from './hermes-home.js';
import { isPiProject } from './pi-agent-dir.js';

/** @typedef {{ id: string, displayName: string, marker: string, scope: string }} Detection */

/**
 * Framework detection rules.
 * Each rule specifies a marker path (relative to project or home) and metadata.
 */
const RULES = [
  // Universal is the cross-client fallback: `.agents/skills/` is the de facto
  // interoperability path, so it is always an eligible target whether or not the
  // directory exists yet. This was written as `existsSync(...) || true`, which is
  // unconditionally true — the existsSync was dead, and the expression read as a
  // debugging leftover rather than a decision (#457). Stated as a constant now,
  // matching UniversalAdapter.detect(), which already returns true outright.
  { id: 'universal', displayName: 'Universal (.agents/)', check: () => true, marker: '.agents/', scope: 'project' },
  // Claude Code
  { id: 'claude-code', displayName: 'Claude Code', check: (dir) => existsSync(resolve(dir, '.claude')), marker: '.claude/', scope: 'project' },
  // OpenCode
  { id: 'opencode', displayName: 'OpenCode', check: (dir) => existsSync(resolve(dir, '.opencode')) || existsSync(resolve(dir, 'opencode.json')), marker: '.opencode/ or opencode.json', scope: 'project' },
  // Cursor
  { id: 'cursor', displayName: 'Cursor', check: (dir) => existsSync(resolve(dir, '.cursor')) || existsSync(resolve(dir, '.cursorrules')), marker: '.cursor/ or .cursorrules', scope: 'project' },
  // Windsurf
  { id: 'windsurf', displayName: 'Windsurf', check: (dir) => existsSync(resolve(dir, '.windsurf')) || existsSync(resolve(dir, '.windsurfrules')), marker: '.windsurf/ or .windsurfrules', scope: 'project' },
  // GitHub Copilot
  { id: 'copilot', displayName: 'GitHub Copilot', check: (dir) => existsSync(resolve(dir, '.github/copilot-instructions.md')), marker: '.github/copilot-instructions.md', scope: 'project' },
  // Codex
  { id: 'codex', displayName: 'OpenAI Codex', check: (dir) => existsSync(resolve(dir, 'AGENTS.md')), marker: 'AGENTS.md', scope: 'project' },
  // Gemini CLI
  { id: 'gemini', displayName: 'Gemini CLI', check: (dir) => existsSync(resolve(dir, '.gemini')), marker: '.gemini/', scope: 'project' },
  // Mistral Vibe
  { id: 'vibe', displayName: 'Mistral Vibe', check: (dir) => existsSync(resolve(dir, '.vibe')), marker: '.vibe/', scope: 'project' },
  // pi (pi.dev): a project's .pi/, except at the home directory, where ~/.pi/
  // is pi's own default agent directory and marks no project (#1006). There is
  // no global rule: global pi is reached with `-f pi -g`.
  { id: 'pi', displayName: 'Pi Coding Agent', check: (dir) => isPiProject(dir), marker: '.pi/', scope: 'project' },
  // Aider
  { id: 'aider', displayName: 'Aider', check: (dir) => existsSync(resolve(dir, '.aider.conf.yml')) || existsSync(resolve(dir, 'CONVENTIONS.md')), marker: '.aider.conf.yml or CONVENTIONS.md', scope: 'project' },
];

const GLOBAL_RULES = [
  // OpenClaw (global only)
  { id: 'openclaw', displayName: 'OpenClaw/NemoClaw', check: () => existsSync(resolve(homedir(), '.openclaw/openclaw.json')) || existsSync(resolve(homedir(), '.nemoclaw')), marker: '~/.openclaw/', scope: 'global' },
  // Hermes (global only) — home per resolveHermesHome() (#604): $HERMES_HOME,
  // Windows-native default (%LOCALAPPDATA%\hermes), then ~/.hermes.
  { id: 'hermes', displayName: 'Hermes Agent', check: () => existsSync(resolve(resolveHermesHome(), 'config.yaml')), marker: '~/.hermes/ (or HERMES_HOME)', scope: 'global' },
  // Antigravity CLI (`agy`) has no auto-detection rule (#1129): its workspace
  // skills share `.agents/skills/` with `universal`, which is always detected,
  // so auto-detecting both would collide on every default install/uninstall/audit.
  // Reached explicitly with `-f antigravity`.
];

/**
 * Detect all frameworks present in the given project directory.
 * @param {string} projectDir - Absolute path to project root
 * @returns {Detection[]}
 */
export function detectFrameworks(projectDir) {
  const detected = [];

  for (const rule of RULES) {
    if (rule.check(projectDir)) {
      detected.push({
        id: rule.id,
        displayName: rule.displayName,
        marker: rule.marker,
        scope: rule.scope,
      });
    }
  }

  for (const rule of GLOBAL_RULES) {
    if (rule.check()) {
      detected.push({
        id: rule.id,
        displayName: rule.displayName,
        marker: rule.marker,
        scope: rule.scope,
      });
    }
  }

  return detected;
}

/**
 * Check if a specific framework is detected.
 * @param {string} projectDir
 * @param {string} frameworkId
 * @returns {boolean}
 */
export function isFrameworkDetected(projectDir, frameworkId) {
  return detectFrameworks(projectDir).some(d => d.id === frameworkId);
}
