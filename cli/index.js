#!/usr/bin/env node
/**
 * agent-almanac CLI — Universal skill/agent/team installer.
 *
 * Installs agentskills.io content into the correct paths for 12+ agentic
 * frameworks using pluggable adapters.
 *
 * Usage:
 *   agent-almanac install <names...>     Install skills by name
 *   agent-almanac list                   List available content
 *   agent-almanac search <query>         Search skills, agents, teams
 *   agent-almanac detect                 Show detected frameworks
 *   agent-almanac audit                  Health check installed content
 *   agent-almanac uninstall <names...>   Remove installed content
 *   agent-almanac campfire [name]        Browse campfires (team circles)
 *   agent-almanac gather <name>          Gather a team around the fire
 *   agent-almanac scatter <name>         Scatter a team (farewell)
 *   agent-almanac tend                   Health check your campfires
 */

import { Command, Option } from 'commander';
// Read the version from the manifest rather than restating it. A hardcoded
// string drifted three ways (#456): the binary printed 0.1.0, cli/README.md
// advertised 1.1.0, and the published package was 1.3.0.
import pkg from '../package.json' with { type: 'json' };
import { createInterface } from 'readline';
import { loadRegistries, resolveItems, filterSkills, search, findTeam, findAgent, agentSkillIdsWithDefaults } from './lib/registry.js';
import { detectAlmanacRoot, isNpmPackageRoot, resolveTargetDir } from './lib/resolver.js';
import { detectFrameworks } from './lib/detector.js';
import { getAdapter, getAdaptersForDetections, listAdapters } from './adapters/index.js';
import { installAll, uninstallAll, auditAll, auditExitCode, warnUnsupportedScopes } from './lib/installer.js';
import { InvalidItemIdError, isPlainItemId } from './lib/item-id.js';
import { readPackageIdentity } from './lib/placement.js';
import { loadManifest, resolveManifest, generateManifest, writeManifest } from './lib/manifest.js';
import { loadState, saveState, recordGather, recordScatter, recordWarm, markWelcomed, getFireStates, getFireState, findSharedSkills } from './lib/state.js';
import * as campfire from './lib/campfire-reporter.js';
import * as reporter from './lib/reporter.js';

const program = new Command();

program
  .name('agent-almanac')
  .description('Universal skill/agent/team installer for agentic CLI frameworks')
  .version(pkg.version)
  .action(async () => {
    // Bare invocation — launch TUI if in a TTY, otherwise show help
    const { startTui } = await import('./lib/tui.js');
    const launched = await startTui();
    if (!launched) program.help();
  });

// ── Shared option parsing ────────────────────────────────────────

function getContext(options) {
  const almanacRoot = options.source || detectAlmanacRoot();
  if (!almanacRoot) {
    reporter.error('Could not detect agent-almanac root. Use --source <path> or run from within the repo.');
    process.exit(1);
  }

  const reg = loadRegistries(almanacRoot);
  // The commander default was removed from every `--scope` option (#607) so an
  // absent flag is distinguishable from an explicit `--scope project`. The
  // effective default is unchanged and lives here; the help text states it.
  // Without this distinction, every bare `almanac install` on a machine where a
  // scope-ignoring framework is detected would warn that a flag the user never
  // typed had been ignored.
  const scope = options.global ? 'global' : (options.scope || 'project');
  const scopeExplicit = Boolean(options.global) || options.scope !== undefined;
  const projectDir = process.cwd();

  // Determine adapters
  let adapters;
  if (options.framework) {
    const adapter = getAdapter(options.framework);
    if (!adapter) {
      reporter.error(`Unknown framework: ${options.framework}. Available: ${listAdapters().map(a => a.id).join(', ')}`);
      process.exit(1);
    }
    adapters = [adapter];
  } else {
    const detections = detectFrameworks(projectDir);
    adapters = getAdaptersForDetections(detections);
  }

  return { reg, almanacRoot, scope, scopeExplicit, projectDir, adapters };
}

// ── Installing from an npm package root (#606) ──────────────────

/**
 * The modes `--from-package` accepts. Only implemented modes belong here:
 * commander rejects any other value with its own message and lists exactly
 * these in the help text, so the help can never offer a mode the CLI lacks.
 * Copy first: it is the safer of the two out of a package (the maintainer's
 * decision D5), and commander lists choices in this order.
 */
const FROM_PACKAGE_MODES = ['copy', 'link'];

/**
 * `--from-package <mode>`, shared by every command that installs.
 *
 * Long-only and kebab-case like `--source <path>` and `--with-deps`, with a
 * `<value>` like `--scope <scope>`. No short letter, because it is an opt-in to
 * a risk, and no commander default, so an absent flag stays distinguishable
 * (#607). Named for the situation it governs — the content comes FROM an
 * installed package — so `--source`, which says where the content is, and this,
 * which says what to do when that place is npm's, read as a pair.
 */
function fromPackageOption() {
  return new Option(
    '--from-package <mode>',
    'Install even though the content root is an npm package (inside node_modules), '
      + 'which is refused by default. copy: copy into each framework\'s folder, marked so that '
      + 'uninstall checks that a copy is unedited before removing it; the copies outlast npm update '
      + 'and npm uninstall. '
      + 'link: symlink into the package; npm update or npm uninstall can break the links',
  ).choices(FROM_PACKAGE_MODES);
}

/** `--force`, for the commands that install: what it replaces, and what it keeps. */
const FORCE_HELP = 'Replace existing content: a link, whoever made it, or a copy you have not edited, '
  + 'with the OS, editor and Python cache files in it and any directory holding nothing else. '
  + 'Where agent-almanac links or copies, any other file or directory it did not make is kept, '
  + 'though a change saved to a copy while --force checks it can be replaced';

/**
 * Refuse to install from an npm package root unless `--from-package` says how.
 *
 * Called by every command that installs (install, sync, gather), right after
 * getContext() and before any item is resolved or anything is written — a dry
 * run included, since a dry run exists to predict the real one.
 * One body, so the refusal, the warning and the parameter each live on one line.
 *
 * `npm uninstall` leaves links into node_modules dangling, and `npm update` can
 * break them or silently change the content under them: under npm's default
 * layout the package is recreated at the same path, so the links follow the new
 * version without a word, except that a link to an item the new version removed
 * dangles (measured; a renamed or moved item, by inference); under a
 * version-keyed layout (npm `install-strategy=linked`, measured; pnpm, by
 * inference) the old directory is pruned and they break.
 * npm says nothing about links it did not make, and `audit` reports only the
 * ones that broke. So the default is to stop and
 * name both ways forward. Every adapter is covered,
 * including the few that write files rather than links, because which adapters
 * run depends on what is detected in the project, not on anything the user
 * chose (#606, decided by the maintainer 2026-10-14).
 * The maintainer re-affirmed this for every run, `-f` runs included, and so
 * for an agent-only pi install, whose agents are generated, never linked
 * (#1065, 2026-11-19): the guard runs before any name is resolved and reads
 * neither the adapters nor the content types, and an adapter declares one
 * `strategy` for all its content types, so it cannot tell a run that links
 * nothing from one that links.
 *
 * With `link`, the warning names the remover to run before `npm uninstall`,
 * one clause for all three callers, each measured against a packed tarball
 * (#606, review rounds 2 and 3, R2-2 and R3-1): `uninstall <names>` after
 * install or sync, `scatter <team>` after gather, either with the install's
 * scope and frameworks. Without `-g`, `uninstall` skips a `-g` install's
 * links. getContext() takes the adapters from `-f`, or else detects them in
 * the current directory, under `-g` too, so the remover needs the install's
 * `-f`, or a directory where `detect` lists the frameworks the install did;
 * the same directory is not enough once a framework's marker is gone.
 * `uninstall` takes no `--from-package`.
 *
 * With `copy` (#606 part 2), each item is copied instead, with a marker that
 * records the package's name and version, read here from its package.json.
 * The NOTE carries the same scope, frameworks and every-name clause as the
 * link warning (critique F6): a bare `audit` after a `-g` copy reads the
 * project scope and reports nothing, which would make the drift warning it
 * promises fail open.
 *
 * Outside an npm package `--from-package` has nothing to govern (D6, refined
 * by the critique): `copy` refuses, because linking instead would downgrade
 * an explicit request for copies, and `link` says on stderr that it has no
 * effect.
 *
 * Every line goes to stderr, like the refusal, not through reporter.warn():
 * on stdout it would precede `gather --json`'s document and make it
 * unparseable. reporter.warn() stays on stdout for its other callers.
 *
 * @param {{ almanacRoot: string }} ctx
 * @param {{ fromPackage?: string }} options
 * @returns {{ placement: 'link' } | { placement: 'copy', copyFrom: { name: string, version: string } }}
 */
function guardPackageRoot(ctx, options) {
  const root = ctx.almanacRoot;
  const mode = options.fromPackage;
  if (!isNpmPackageRoot(root)) {
    if (mode === 'copy') {
      reporter.error(`Not copying from ${root}: it is not an npm package, and \`--from-package copy\` copies only out of one. Without \`--from-package\`, install links to it.`);
      process.exit(1);
    }
    if (mode === 'link') console.error(reporter.chalk.yellow(`  NOTE: --from-package link has no effect: ${root} is not an npm package; linking as usual.`));
    return { placement: 'link' };
  }
  if (mode === 'copy') {
    const copyFrom = readPackageIdentity(root);
    if (!copyFrom) {
      reporter.error(`Cannot copy from ${root}: its package.json names no package and version to record. Use --source <clone> or --from-package link.`);
      process.exit(1);
    }
    console.error(reporter.chalk.yellow(copyNote(root, copyFrom)));
    return { placement: 'copy', copyFrom };
  }
  if (mode !== 'link') refusePackageRoot(root);
  console.error(reporter.chalk.yellow(`  WARN: Linking into the npm package at ${root}. \`npm update\` of agent-almanac can break these links, and \`agent-almanac audit\` reports any that broke; \`npm uninstall\` leaves them dangling and removes that command too, so remove them first with the same scope and frameworks (the install's \`-g\`/\`--scope\` and \`-f\`; without \`-f\`, run it where \`agent-almanac detect\` lists the frameworks the install did): \`agent-almanac uninstall <names>\`, or \`agent-almanac scatter <team>\` after \`gather\`.`));
  return { placement: 'link' };
}

/** The line `--from-package copy` prints on stderr before it copies. */
function copyNote(root, { name, version }) {
  return `  NOTE: Copying from the npm package at ${root} (${name} ${version}). `
    + 'The copies stay as they are through `npm update` and `npm uninstall`. '
    + '`agent-almanac audit` warns when this CLI\'s version differs from theirs, and '
    + '`agent-almanac uninstall <names>` (`agent-almanac scatter <team>` after `gather`) removes a copy only while it is unedited. '
    + 'Run both with the same scope and frameworks (the install\'s `-g`/`--scope` and `-f`; without `-f`, '
    + 'run them where `agent-almanac detect` lists the frameworks the install did), '
    + 'and give `uninstall` every id on the install\'s `+` lines.';
}

/** Print the refusal and exit 1, the code getContext() uses for a root it cannot use. */
function refusePackageRoot(root) {
  reporter.error(
    `Not installing from the npm package at ${root}: \`npm uninstall\` leaves links into node_modules `
      + 'dangling, and `npm update` can break them or silently change the content under them.\n'
      + '    Either install from a clone:      --source <clone>\n'
      + '    or copy out of the package:       --from-package copy\n'
      + '    or link into the package anyway:  --from-package link',
  );
  process.exit(1);
}

/**
 * The options every installAll() call passes: the four call sites (install,
 * install from a manifest, sync and gather) build them here, so the
 * placement `guardPackageRoot()` chose reaches every adapter.
 *
 * @param {ReturnType<typeof getContext>} ctx
 * @param {{ dryRun?: boolean, force?: boolean }} options - The command's options
 * @param {ReturnType<typeof guardPackageRoot>} placed
 * @param {object} [overrides]
 */
function installOptions(ctx, options, placed, overrides = {}) {
  return {
    dryRun: options.dryRun,
    force: options.force,
    almanacRoot: ctx.almanacRoot,
    scopeExplicit: ctx.scopeExplicit,
    placement: placed.placement,
    copyFrom: placed.copyFrom,
    ...overrides,
  };
}

// ── install ──────────────────────────────────────────────────────

program
  .command('install [names...]')
  .description('Install skills, agents, or teams')
  .option('-d, --domain <domain>', 'Install all skills from a domain')
  .option('-c, --complexity <level>', 'Filter by complexity (basic/intermediate/advanced)')
  .option('-a, --agent <id>', 'Install an agent definition')
  .option('-t, --team <id>', 'Install a team definition')
  .option('--with-deps', 'Also install agent skills / team agents+skills')
  .option('-f, --framework <id>', 'Target specific framework (default: auto-detect)')
  .option('-g, --global', 'Install to global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('-n, --dry-run', 'Preview without making changes')
  .option('--force', FORCE_HELP)
  .option('--source <path>', 'Path to agent-almanac root')
  .addOption(fromPackageOption())
  .action(async (names, options) => {
    const ctx = getContext(options);
    const placed = guardPackageRoot(ctx, options);

    // If no args, try manifest
    if (names.length === 0 && !options.domain && !options.agent && !options.team) {
      const manifest = loadManifest();
      if (manifest) {
        const resolved = resolveManifest(manifest, ctx.reg);
        const totalItems = resolved.skills.length + resolved.agents.length + resolved.teams.length;
        if (totalItems === 0) { reporter.error('Manifest resolved to 0 items.'); process.exit(1); }
        if (options.dryRun) reporter.printDryRun();
        console.log(`\nInstalling ${totalItems} item(s) from agent-almanac.yml...\n`);
        const results = await installAll(resolved, ctx.adapters, ctx.projectDir, ctx.scope,
          installOptions(ctx, options, placed));
        reporter.printResults(results);
        return;
      }
      reporter.error('Nothing to install. Provide skill names, --domain, --agent, --team, or create agent-almanac.yml.');
      process.exit(1);
    }

    const resolved = resolveItems(ctx.reg, names, {
      domain: options.domain,
      complexity: options.complexity,
      agent: options.agent,
      team: options.team,
      withDeps: options.withDeps,
    });

    const totalItems = resolved.skills.length + resolved.agents.length + resolved.teams.length;
    if (totalItems === 0) {
      reporter.error('No matching items found.');
      process.exit(1);
    }

    if (options.dryRun) reporter.printDryRun();

    console.log(`\nInstalling ${totalItems} item(s) to ${ctx.adapters.map(a => a.constructor.displayName).join(', ')}...\n`);

    const results = await installAll(resolved, ctx.adapters, ctx.projectDir, ctx.scope,
      installOptions(ctx, options, placed));

    reporter.printResults(results);
  });

// ── uninstall ────────────────────────────────────────────────────

program
  .command('uninstall <names...>')
  .description('Remove installed skills, agents, or teams')
  .option('-f, --framework <id>', 'Target specific framework')
  .option('-g, --global', 'Uninstall from global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('-n, --dry-run', 'Preview without making changes')
  .option('--source <path>', 'Path to agent-almanac root')
  .action(async (names, options) => {
    const ctx = getContext(options);

    const resolved = resolveItems(ctx.reg, names, {});

    if (options.dryRun) reporter.printDryRun();

    console.log(`\nUninstalling ${names.length} item(s)...\n`);

    const results = await uninstallAll(resolved, ctx.adapters, ctx.projectDir, ctx.scope, {
      dryRun: options.dryRun,
      scopeExplicit: ctx.scopeExplicit,
    });

    reporter.printResults(results);
  });

// ── list ─────────────────────────────────────────────────────────

program
  .command('list')
  .description('List available or installed content')
  .option('-d, --domain <domain>', 'Filter by domain')
  .option('-c, --complexity <level>', 'Filter by complexity')
  .option('--agents', 'List agents only')
  .option('--teams', 'List teams only')
  .option('--installed', 'Show installed content only')
  .option('--domains', 'List available domains')
  .option('-f, --framework <id>', 'Filter installed by framework')
  .option('-g, --global', 'List from global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('--source <path>', 'Path to agent-almanac root')
  .action(async (options) => {
    const ctx = getContext(options);

    if (options.domains) {
      console.log(`\n${ctx.reg.domains.length} domains:\n`);
      for (const domain of ctx.reg.domains.sort()) {
        const count = filterSkills(ctx.reg, { domain }).length;
        console.log(`  ${reporter.chalk.cyan(domain.padEnd(28))} ${reporter.chalk.dim(`${count} skills`)}`);
      }
      return;
    }

    if (options.installed) {
      console.log('\nInstalled content:\n');
      // The fourth path that reads a scope an adapter may not honour. It calls
      // listInstalled() directly rather than going through installer.js, so it
      // does not inherit the warning from installAll/uninstallAll/auditAll —
      // `list --installed --scope project` would otherwise report hermes's
      // GLOBAL content under a project heading, silently (#607).
      warnUnsupportedScopes(ctx.adapters, ctx.scope, {
        contentTypes: [...new Set(ctx.adapters.flatMap((a) => a.constructor.contentTypes ?? []))],
        explicit: ctx.scopeExplicit,
        verb: 'reading',
      });
      for (const adapter of ctx.adapters) {
        const items = await adapter.listInstalled(ctx.projectDir, ctx.scope);
        if (items.length > 0) {
          console.log(reporter.chalk.bold(`  ${adapter.constructor.displayName}:`));
          for (const item of items) {
            const status = item.broken ? reporter.chalk.red(' (broken)') : '';
            // A copy made with --from-package copy names the package it came from.
            const copy = item.copy ? reporter.chalk.dim(` (copy, ${item.copy.name} ${item.copy.version})`) : '';
            console.log(`    ${reporter.chalk.cyan(item.id)} ${reporter.chalk.dim(item.type)}${status}${copy}`);
          }
        }
      }
      return;
    }

    if (options.agents) {
      console.log(`\n${ctx.reg.agents.length} agents:\n`);
      reporter.printItemTable(ctx.reg.agents);
      return;
    }

    if (options.teams) {
      console.log(`\n${ctx.reg.teams.length} teams:\n`);
      reporter.printItemTable(ctx.reg.teams);
      return;
    }

    // Default: list skills
    const skills = options.domain
      ? filterSkills(ctx.reg, { domain: options.domain, complexity: options.complexity })
      : ctx.reg.skills;

    console.log(`\n${skills.length} skills${options.domain ? ` in ${options.domain}` : ''}:\n`);
    reporter.printItemTable(skills);
  });

// ── search ───────────────────────────────────────────────────────

program
  .command('search <query>')
  .description('Search skills, agents, and teams')
  .option('--source <path>', 'Path to agent-almanac root')
  .action(async (query, options) => {
    const almanacRoot = options.source || detectAlmanacRoot();
    if (!almanacRoot) {
      reporter.error('Could not detect agent-almanac root.');
      process.exit(1);
    }
    const reg = loadRegistries(almanacRoot);

    const results = search(reg, query);
    console.log(`\n${results.length} result(s) for "${query}":\n`);
    reporter.printItemTable(results);
  });

// ── detect ───────────────────────────────────────────────────────

program
  .command('detect')
  .description('Show detected agentic frameworks')
  .action(async () => {
    const detections = detectFrameworks(process.cwd());
    console.log();
    reporter.printDetections(detections);
    console.log();

    // Show which have adapters
    const available = listAdapters();
    const noAdapter = detections.filter(d => !available.some(a => a.id === d.id));
    if (noAdapter.length > 0) {
      console.log(reporter.chalk.dim(`  Detected but no adapter yet: ${noAdapter.map(d => d.displayName).join(', ')}`));
    }
  });

// ── audit ────────────────────────────────────────────────────────

program
  .command('audit')
  .description('Health check installed content across frameworks')
  .option('-f, --framework <id>', 'Audit specific framework only')
  .option('-g, --global', 'Audit global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('--source <path>', 'Path to agent-almanac root')
  .addHelpText('after', `
Exit codes:
  0  audit ran and found no errors
  2  an adapter crashed, so that framework has no verdict
  3  audit ran and found errors

  1 is reserved for usage and loader errors (unknown --framework,
  undetectable almanac root, missing dependencies).

Examples:
  agent-almanac audit
  agent-almanac audit --framework claude-code
  agent-almanac audit --global`)
  .action(async (options) => {
    const ctx = getContext(options);

    console.log('\nAudit results:\n');
    // Copies are compared with this CLI's own package (D3): it is always
    // there, it is what `npm update -g` changes, and it is what
    // `install --force --from-package copy` copies from outside a checkout.
    const results = await auditAll(ctx.adapters, ctx.projectDir, ctx.scope, ctx.scopeExplicit,
      { name: pkg.name, version: pkg.version });
    reporter.printAudit(results);

    // An empty result set prints nothing at all, which reads exactly like a
    // clean bill of health (#439).
    //
    // This is currently unreachable, and deliberately kept anyway. The universal
    // rule in cli/lib/detector.js is `check: () => true` — a deliberate constant
    // (#457), since `.agents/` is the cross-client fallback target — so detection
    // never returns an empty list, and --framework always yields exactly one
    // adapter. If universal ever becomes conditional, this branch starts
    // mattering immediately; it is three lines to keep and a silent false-clean
    // to omit. Do not read the presence of this guard as evidence that the empty
    // case has been observed.
    if (results.length === 0) {
      reporter.warn('No frameworks detected — nothing was audited.');
    }
    console.log();

    // Every result is printed before this point: the report is the useful
    // output, and exiting non-zero must not cost the user the reason why.
    process.exitCode = auditExitCode(results);
  });

// ── bundle ──────────────────────────────────────────────────

program
  .command('bundle')
  .description('Generate a bundled system prompt from installed edge content')
  .option('-f, --framework <id>', 'Target specific framework (default: ai-edge)', 'ai-edge')
  .option('--max-tokens <n>', 'Token budget for the bundle', parseInt, 4000)
  .option('--source <path>', 'Path to agent-almanac root')
  .action(async (options) => {
    const adapter = getAdapter(options.framework);
    if (!adapter) {
      reporter.error(`Unknown framework: ${options.framework}`);
      process.exit(1);
    }
    if (typeof adapter.bundle !== 'function') {
      reporter.error(`The ${options.framework} adapter does not support bundling.`);
      process.exit(1);
    }

    const projectDir = process.cwd();
    const result = await adapter.bundle(projectDir, { maxTokens: options.maxTokens });
    console.log(`\nBundle written to ${reporter.chalk.cyan(result.path)}`);
    console.log(`  ${result.skills} skill(s) included (budget: ${options.maxTokens} tokens)\n`);
  });

// ── init ─────────────────────────────────────────────────────────

program
  .command('init')
  .description('Generate an agent-almanac.yml manifest')
  .option('--source <path>', 'Path to agent-almanac root')
  .action(async (options) => {
    const almanacRoot = options.source || detectAlmanacRoot();
    if (!almanacRoot) {
      reporter.error('Could not detect agent-almanac root.');
      process.exit(1);
    }

    const reg = loadRegistries(almanacRoot);
    const detections = detectFrameworks(process.cwd());
    const frameworkIds = detections.map(d => d.id).filter(id => id !== 'universal');

    const manifest = generateManifest({
      source: almanacRoot,
      frameworks: frameworkIds.length > 0 ? frameworkIds : undefined,
      skills: ['# Add skill names or domain references here'],
      agents: ['# Add agent names here'],
      teams: ['# Add team names here'],
    });

    const path = writeManifest(manifest);
    console.log(`\nCreated ${reporter.chalk.cyan(path)}`);
    console.log(`\nAvailable: ${reg.totalSkills} skills across ${reg.domains.length} domains, ${reg.totalAgents} agents, ${reg.totalTeams} teams`);
    console.log(`Edit the file, then run ${reporter.chalk.cyan('agent-almanac install')} to apply.\n`);
  });

// ── sync ─────────────────────────────────────────────────────────

program
  .command('sync')
  .description('Reconcile installed state with agent-almanac.yml')
  .option('-f, --framework <id>', 'Target specific framework')
  .option('-g, --global', 'Sync global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('-n, --dry-run', 'Preview without making changes')
  .option('--source <path>', 'Path to agent-almanac root')
  .addOption(fromPackageOption())
  .action(async (options) => {
    const manifest = loadManifest();
    if (!manifest) {
      reporter.error('No agent-almanac.yml found. Run "agent-almanac init" first.');
      process.exit(1);
    }

    const ctx = getContext(options);
    const placed = guardPackageRoot(ctx, options);
    const desired = resolveManifest(manifest, ctx.reg);
    const desiredSkillIds = new Set(desired.skills.map(s => s.id));

    if (options.dryRun) reporter.printDryRun();

    // Install missing
    console.log('\nSync: installing missing items...\n');
    const installResults = await installAll(desired, ctx.adapters, ctx.projectDir, ctx.scope,
      installOptions(ctx, options, placed));

    // Find items to remove (installed but not in manifest) — universal adapter only
    const universalAdapter = ctx.adapters.find(a => a.constructor.id === 'universal');
    let removeResults = [];
    if (universalAdapter) {
      const installed = await universalAdapter.listInstalled(ctx.projectDir, ctx.scope);
      // A directory entry whose name is not a plain id was not written by this
      // CLI, which installs plain ids only (cli/lib/item-id.js). Leave it alone
      // rather than hand it to uninstallAll, which would refuse the whole sync.
      const extra = installed.filter(i => !desiredSkillIds.has(i.id) && isPlainItemId(i.id));
      if (extra.length > 0) {
        console.log('Sync: removing extra items...\n');
        removeResults = await uninstallAll(
          { skills: extra, agents: [], teams: [] },
          [universalAdapter],
          ctx.projectDir,
          ctx.scope,
          { dryRun: options.dryRun, scopeExplicit: ctx.scopeExplicit },
        );
      }
    }

    reporter.printResults([...installResults, ...removeResults]);
  });

// ── campfire ─────────────────────────────────────────────────────

program
  .command('campfire [name]')
  .description('Browse campfires (team circles)')
  .option('--all', 'Show all available campfires')
  .option('--map', 'Show shared agents between campfires')
  .option('--web', 'Open campfire view in the viz')
  .option('--json', 'Output as JSON')
  .option('--source <path>', 'Path to agent-almanac root')
  .addHelpText('after', '\nExamples:\n  agent-almanac campfire --all\n  agent-almanac campfire r-package-review\n  agent-almanac campfire --map')
  .action(async (name, options) => {
    const almanacRoot = options.source || detectAlmanacRoot();
    if (!almanacRoot) {
      reporter.error('Could not detect agent-almanac root.');
      process.exit(1);
    }
    const reg = loadRegistries(almanacRoot);
    const state = loadState();

    // JSON mode
    if (options.json) {
      const fires = getFireStates(state);
      campfire.printJson({
        fires,
        totalTeams: reg.teams.length,
        wanderers: state.wanderers || [],
      });
      return;
    }

    // Map mode
    if (options.map) {
      campfire.printCampfireMap(reg.teams, state);
      return;
    }

    // Web mode — open viz with campfire URL params
    if (options.web) {
      const gathered = Object.keys(state.fires).join(',');
      const url = `http://localhost:5173/?mode=campfire${gathered ? `&gathered=${gathered}` : ''}`;
      console.log(`\nOpening: ${reporter.chalk.cyan(url)}\n`);
      const { exec } = await import('child_process');
      exec(`xdg-open "${url}" 2>/dev/null || open "${url}" 2>/dev/null || start "${url}"`);
      return;
    }

    // All mode — categorized list
    if (options.all) {
      campfire.printCampfireList({ teams: reg.teams, state, reg });
      return;
    }

    // Specific fire detail
    if (name) {
      const team = findTeam(reg, name);
      if (!team) {
        reporter.error(`Unknown campfire: ${name}`);
        process.exit(1);
      }
      const fireData = state.fires[name] || null;
      campfire.printFireSummary({ team, fireData, reg });
      return;
    }

    // Default: show gathered fires or welcome
    const fires = getFireStates(state);
    if (fires.length === 0) {
      if (!state.welcomed) {
        campfire.printWelcome(reg.teams.length);
        saveState(markWelcomed(state));
      } else {
        console.log();
        console.log(reporter.chalk.dim('  No fires burning.'));
        console.log(reporter.chalk.dim(`  Type 'agent-almanac campfire --all' to browse, or 'agent-almanac gather <name>' to light a fire.`));
        console.log();
      }
    } else {
      campfire.printTend(fires);
    }
  });

// ── gather ──────────────────────────────────────────────────────

program
  .command('gather <name>')
  .description('Gather a team around the campfire')
  .option('--ceremonial', 'Show each practice (skill) arriving')
  .option('--only <agents>', 'Partial gathering — comma-separated agent IDs')
  .option('-f, --framework <id>', 'Target specific framework')
  .option('-g, --global', 'Install to global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('-n, --dry-run', 'Preview without making changes')
  .option('-q, --quiet', 'No ceremony, just install')
  .option('--json', 'Output as JSON')
  .option('--source <path>', 'Path to agent-almanac root')
  .addOption(fromPackageOption())
  .addHelpText('after', '\nExamples:\n  agent-almanac gather tending\n  agent-almanac gather r-package-review --ceremonial\n  agent-almanac gather tending --only mystic,gardener')
  .action(async (name, options) => {
    const ctx = getContext(options);
    const placed = guardPackageRoot(ctx, options);
    const state = loadState();

    // Resolve team
    const team = findTeam(ctx.reg, name);
    if (!team) {
      reporter.error(`Unknown campfire: ${name}. Use 'agent-almanac campfire --all' to browse.`);
      process.exit(1);
    }

    // Warn if already gathered (re-gather confirmation)
    if (state.fires[name] && !options.dryRun && !options.quiet && !options.json) {
      console.log(`\n  The ${name} fire is already burning. Regather?`);
      const answer = await askYesNo();
      if (!answer) {
        console.log(reporter.chalk.dim('\n  The fire still burns.\n'));
        return;
      }
    }

    // Resolve members (filter --only if provided)
    let memberIds = team.members || [];
    if (options.only) {
      const onlyIds = options.only.split(',').map(s => s.trim());
      memberIds = memberIds.filter(m => onlyIds.includes(m));
      if (memberIds.length === 0) {
        reporter.error(`No matching agents in --only. Available: ${(team.members || []).join(', ')}`);
        process.exit(1);
      }
    }

    // Resolve agents and their skills
    const agents = [];
    const allSkillItems = [];
    const allAgentItems = [];

    for (const memberId of memberIds) {
      const agent = findAgent(ctx.reg, memberId);
      if (!agent) continue;
      allAgentItems.push(agent);

      const agentSkillIds = agentSkillIdsWithDefaults(ctx.reg, agent);
      const agentSkills = agentSkillIds.map(sid =>
        ctx.reg.skills.find(s => s.id === sid),
      ).filter(Boolean);

      agents.push({
        id: memberId,
        lead: memberId === team.lead,
        skills: agentSkillIds,
      });

      for (const skill of agentSkills) {
        if (!allSkillItems.some(s => s.id === skill.id)) {
          allSkillItems.push(skill);
        }
      }
    }

    // Find skills already installed from other fires
    const sharedSkills = findSharedSkills(state, ctx.reg);

    // Install via the standard machinery
    const resolved = {
      skills: allSkillItems,
      agents: allAgentItems,
      teams: [team],
    };

    // Under --json stdout is the document, so the header and the installer's
    // warnings go to stderr (#984).
    if (options.dryRun) reporter.printDryRun({ stderr: options.json === true });

    const installResults = await installAll(resolved, ctx.adapters, ctx.projectDir, ctx.scope,
      installOptions(ctx, options, placed, { force: false, warn: options.json ? reporter.warnOnStderr : reporter.warn }));

    // Categorize results
    const installed = installResults.filter(r => r.action === 'created').map(r => r.item.id);
    const skipped = installResults.filter(r => r.action === 'skipped').map(r => r.item.id);
    const failed = installResults.filter(r => r.error).map(r => ({ id: r.item.id, error: r.error }));

    // JSON output
    if (options.json) {
      campfire.printJson({
        team: name,
        agents: memberIds,
        skillsInstalled: installed.length,
        skillsSkipped: skipped.length,
        skillsFailed: failed.length,
        state: 'burning',
      });
    } else if (options.quiet) {
      // Standard reporter output
      reporter.printResults(installResults);
    } else {
      // Ceremony output
      const partial = options.only && memberIds.length < (team.members || []).length;
      if (partial) {
        console.log(reporter.chalk.dim(`\n  Partial gathering: ${name} fire burns with ${memberIds.length} of ${(team.members || []).length} keepers.`));
      }
      campfire.printArrival({
        teamId: name,
        agents,
        results: { installed, skipped, failed },
        ceremonial: options.ceremonial || false,
        alreadyBurning: sharedSkills,
      });
    }

    // gather never passes --force, so an entry it found in the way stays: a
    // link that copy mode does not replace by itself, a copy of another
    // version, an entry agent-almanac did not make. Its ceremony and JSON say
    // only "skipped", so each is named here (#993 §3 for links; critique F14
    // for other versions). stderr, so `gather --json` stays one document.
    // Skipped only where printResults() has already printed every note with
    // its result: under --quiet without --json, since --json takes the output
    // first (#1003, as scatter's failure loop below). A copy already at
    // this version is not news. In link mode a link site keeps what it finds
    // without a note; a generated site (windsurf, ai-edge, vibe agents, pi
    // agents, antigravity agents) names what it kept or took over, and that is
    // printed here too.
    if (options.json || !options.quiet) {
      for (const r of installResults) {
        if (r.note && r.reason !== 'already-copied') {
          console.error(reporter.chalk.yellow(`  NOTE: ${r.item.id} [${r.adapter}] ${r.path}: ${r.note}`));
        }
      }
    }

    // Update state (unless dry-run)
    if (!options.dryRun) {
      const failedIds = failed.map(f => f.id);
      recordGather(state, name, memberIds, allSkillItems.length, failedIds);
      saveState(state);
    }
  });

// ── scatter ─────────────────────────────────────────────────────

program
  .command('scatter <name>')
  .description('Scatter a team (farewell ceremony)')
  .option('--ceremonial', 'Show each practice scattering')
  .option('-f, --framework <id>', 'Target specific framework')
  .option('-g, --global', 'Uninstall from global scope')
  .option('--scope <scope>', 'Scope: project, workspace, global (default: project)')
  .option('-n, --dry-run', 'Preview without making changes')
  .option('-q, --quiet', 'No ceremony, just uninstall')
  .option('--json', 'Output as JSON')
  .option('-y, --yes', 'Skip confirmation')
  .option('--source <path>', 'Path to agent-almanac root')
  .addHelpText('after', '\nExamples:\n  agent-almanac scatter tending\n  agent-almanac scatter r-package-review -y')
  .action(async (name, options) => {
    const ctx = getContext(options);
    const state = loadState();

    const team = findTeam(ctx.reg, name);
    if (!team) {
      reporter.error(`Unknown campfire: ${name}`);
      process.exit(1);
    }

    if (!state.fires[name]) {
      reporter.error(`The ${name} fire is not burning. Nothing to scatter.\n  Try 'agent-almanac gather ${name}' to light this fire first.`);
      process.exit(1);
    }

    // Resolve what to remove
    const memberIds = team.members || [];

    const agents = [];
    const allSkillItems = [];
    const allAgentItems = [];

    for (const memberId of memberIds) {
      const agent = findAgent(ctx.reg, memberId);
      if (!agent) continue;

      const agentSkillIds = agentSkillIdsWithDefaults(ctx.reg, agent);
      const agentSkills = agentSkillIds.map(sid =>
        ctx.reg.skills.find(s => s.id === sid),
      ).filter(Boolean);

      agents.push({
        id: memberId,
        lead: memberId === team.lead,
        skills: agentSkillIds,
      });

      allAgentItems.push(agent);
      for (const skill of agentSkills) {
        if (!allSkillItems.some(s => s.id === skill.id)) {
          allSkillItems.push(skill);
        }
      }
    }

    // Find skills/agents needed by other fires. Every agent there brings the
    // default skills too, so another fire keeps them (#994).
    const otherFires = Object.entries(state.fires).filter(([id]) => id !== name);
    const keptSkills = [];
    const keptAgents = [];

    for (const skill of allSkillItems) {
      for (const [otherId, otherFire] of otherFires) {
        const otherAgentIds = otherFire.agents || [];
        for (const oaId of otherAgentIds) {
          const oa = findAgent(ctx.reg, oaId);
          if (oa && agentSkillIdsWithDefaults(ctx.reg, oa).includes(skill.id)) {
            keptSkills.push({ id: skill.id, reason: otherId });
            break;
          }
        }
        if (keptSkills.some(k => k.id === skill.id)) break;
      }
    }

    for (const agent of allAgentItems) {
      for (const [otherId, otherFire] of otherFires) {
        if ((otherFire.agents || []).includes(agent.id)) {
          keptAgents.push({ id: agent.id, reason: otherId });
          break;
        }
      }
    }

    const keptSkillIds = new Set(keptSkills.map(k => k.id));
    const keptAgentIds = new Set(keptAgents.map(k => k.id));
    const toRemoveSkills = allSkillItems.filter(s => !keptSkillIds.has(s.id));
    const toRemoveAgents = allAgentItems.filter(a => !keptAgentIds.has(a.id));

    const totalSkills = allSkillItems.length;

    // Confirmation (unless --yes or --quiet or --dry-run)
    if (!options.yes && !options.quiet && !options.dryRun && !options.json) {
      campfire.printScatterConfirm(team, totalSkills);
      const answer = await askYesNo();
      if (!answer) {
        console.log(reporter.chalk.dim('\n  The fire still burns.\n'));
        return;
      }
    }

    // Under --json stdout is the document, as in gather (#984).
    if (options.dryRun) reporter.printDryRun({ stderr: options.json === true });

    // Uninstall via standard machinery (only items not shared)
    const resolved = {
      skills: toRemoveSkills,
      agents: toRemoveAgents,
      teams: [team],
    };

    const uninstallResults = await uninstallAll(resolved, ctx.adapters, ctx.projectDir, ctx.scope, {
      dryRun: options.dryRun,
      scopeExplicit: ctx.scopeExplicit,
      warn: options.json ? reporter.warnOnStderr : reporter.warn,
    });

    // A copy edited since it was copied is kept, not removed (D1). This is
    // read from what uninstallAll did, not from the plan above, which lists
    // every item it set out to remove. Sorted, so --json does not depend on
    // the order the team's agents list their skills (review round 1, F8).
    const copiesKept = [...new Set(uninstallResults.filter(r => r.reason === 'edited').map(r => r.item.id))].sort();

    if (options.json) {
      campfire.printJson({
        team: name,
        skillsRemoved: toRemoveSkills.length,
        skillsKept: keptSkills.length,
        agentsKept: keptAgents.length,
        copiesKept,
      });
    } else if (options.quiet) {
      reporter.printResults(uninstallResults);
    } else {
      const skillIds = new Set(toRemoveSkills.map(s => s.id));
      campfire.printScatter({
        teamId: name,
        agents,
        results: {
          removed: toRemoveSkills.map(s => s.id),
          kept: keptSkills,
          keptAgents,
          keptEdited: copiesKept.filter(id => skillIds.has(id)),
        },
        ceremonial: options.ceremonial || false,
      });
    }

    // The ceremony's list of practices and --json's skillsRemoved are built
    // from the plan, not from what the removal did, and neither carries a
    // failure, so each removal that failed is named here: a copy whose
    // staging directory could not be deleted has left its install path, and no
    // listing shows it (discard(), #999). stderr, so `scatter --json` stays one
    // document. Skipped only where printResults() has already printed every
    // failure with its result, in the same words as this line: under --quiet
    // without --json, since --json takes the output first (review round 1).
    if (options.json || !options.quiet) {
      for (const r of uninstallResults) {
        if (r.error) {
          console.error(`  ${reporter.chalk.red('!')} ${r.item.id} ${reporter.chalk.dim(`[${r.adapter}]`)} ${reporter.chalk.red(r.error)}`);
        }
      }
    }

    // Update state
    if (!options.dryRun) {
      recordScatter(state, name);
      saveState(state);
    }
  });

// ── tend ────────────────────────────────────────────────────────

program
  .command('tend')
  .description('Tend your campfires (health check)')
  .option('-n, --dry-run', 'Check fire health without warming')
  .option('--json', 'Output as JSON')
  .option('--source <path>', 'Path to agent-almanac root')
  .addHelpText('after', '\nExamples:\n  agent-almanac tend\n  agent-almanac tend --dry-run')
  .action(async (options) => {
    const almanacRoot = options.source || detectAlmanacRoot();
    if (!almanacRoot) {
      reporter.error('Could not detect agent-almanac root.');
      process.exit(1);
    }
    const reg = loadRegistries(almanacRoot);
    const state = loadState();
    const fires = getFireStates(state);

    // Before the empty case: under --json stdout is one document, with no
    // fire burning too (#984).
    if (options.json) {
      campfire.printJson({ fires });
      return;
    }

    if (fires.length === 0) {
      console.log(reporter.chalk.dim('\n  No fires to tend. Gather a campfire first.\n'));
      return;
    }

    // Enrich fire data with registry info
    const enrichedFires = fires.map(fire => {
      const team = findTeam(reg, fire.id);
      return {
        ...fire,
        description: team?.description || '',
        coordination: team?.coordination || '',
      };
    });

    campfire.printTend(enrichedFires);

    // Update lastWarmed on all fires (tending is warming) — unless --dry
    if (!options.dryRun) {
      for (const fire of fires) {
        recordWarm(state, fire.id);
      }
      saveState(state);
    }
  });

// ── Demo ────────────────────────────────────────────────────────

program
  .command('demo')
  .description('Preview campfire visuals — fire states and team icons')
  .addHelpText('after', `
Examples:
  agent-almanac demo`)
  .action(async () => {
    const { canInlineImage, renderInlineImage } = await import('./lib/inline-image.js');
    const { getCampfirePng, getTeamStrip, getAgentPng } = await import('./lib/sprites.js');
    const { buildFireScene } = await import('./lib/scene.js');

    const maxWidth = process.stdout.columns || 120;
    const inline = canInlineImage();

    console.log();
    console.log(campfire.C.warm(`  Campfire demo ${campfire.C.dim(`(inline images: ${inline ? 'yes' : 'no'})`)}`));
    console.log();

    // Fire states.
    for (const state of ['burning', 'embers', 'cold']) {
      console.log(campfire.C.dim(`  ── ${state} ──`));
      const scene = buildFireScene({ state, maxWidth });
      for (const line of scene) console.log(line);
      console.log();
    }

    // Team strip.
    if (inline) {
      const almanac = detectAlmanacRoot();
      const reg = loadRegistries(almanac);
      const teamIds = reg.teams.map(t => t.id);
      for (const id of teamIds) {
        const team = findTeam(reg, id);
        if (!team) continue;
        const strip = getTeamStrip(id);
        if (!strip) continue;
        console.log(campfire.C.dim(`  ── ${id} ──`));
        console.log(renderInlineImage(strip, { heightPx: 120 }));
      }
    }
  });

// ── Utility ─────────────────────────────────────────────────────

function askYesNo() {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question('  ', (answer) => {
      rl.close();
      resolve(answer.toLowerCase().startsWith('y'));
    });
  });
}

// ── Parse and run ────────────────────────────────────────────────

// installAll/uninstallAll refuse an item name that is not a plain id before
// touching anything. Report it as a refusal, exit 1, not as a stack trace;
// every other error keeps its old behaviour.
program.parseAsync().catch((err) => {
  if (err instanceof InvalidItemIdError) {
    reporter.error(err.message);
    process.exitCode = 1;
    return;
  }
  throw err;
});
