// outcome-vocabulary.test.js: verify-agent-output and record-negative-evidence share one set of
// check outcomes (#649, #650).
//
// The block between the outcome-vocabulary markers is a hand-maintained copy in two English
// SKILL.md files. The i18n fence gate compares a mirror with its own English source, never two
// English files with each other, so nothing else would notice the copies drifting apart. This
// file is that owner, in the shape of continue-here-blocks.test.js:
//
//   1. DRIFT: each skill carries exactly one block, and the two blocks are byte-identical.
//   2. VALUES: the block defines exactly the five outcomes, in its table and in its yaml fence,
//      and the fence's `check` object has exactly the four fields the records use.
//   3. USE: every `outcome` value written anywhere in either skill's SKILL.md or
//      references/EXAMPLES.md (any fence, any language, or prose) is one of the five, and every
//      `check` object in a yaml or jsonl example has exactly the four fields. A value inside a
//      string the scan cannot see as `outcome: <value>` or `"outcome": "<value>"` is not covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yamlLib from 'js-yaml';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILLS = ['verify-agent-output', 'record-negative-evidence'];
const OUTCOMES = ['verified', 'failed', 'unresolvable', 'absent', 'not_checked'];
const CHECK_FIELDS = ['outcome', 'checked_by', 'at', 'evidence'];
const BEGIN = '<!-- outcome-vocabulary:begin';
const END = '<!-- outcome-vocabulary:end -->';

const skillText = (id) => readFileSync(join(REPO_ROOT, 'skills', id, 'SKILL.md'), 'utf8');
const count = (text, needle) => text.split(needle).length - 1;

function blockOf(id) {
  const text = skillText(id);
  assert.equal(count(text, BEGIN), 1, `${id}: expected exactly one "${BEGIN}" marker, found ${count(text, BEGIN)}`);
  assert.equal(count(text, END), 1, `${id}: expected exactly one "${END}" marker, found ${count(text, END)}`);
  const start = text.indexOf(BEGIN);
  const stop = text.indexOf(END);
  assert.ok(start < stop, `${id}: the end marker comes before the begin marker`);
  return text.slice(start, stop + END.length);
}

test('each skill carries one outcome-vocabulary block, byte-identical in both', () => {
  const [first, second] = SKILLS.map(blockOf);
  assert.equal(second, first, `${SKILLS[1]} and ${SKILLS[0]} carry different outcome-vocabulary blocks; edit both in the same commit`);
});

test('the block defines exactly the five outcomes, in its table and in its yaml fence', () => {
  const block = blockOf(SKILLS[0]);
  const lines = block.split('\n');
  const separator = lines.findIndex((line) => line.startsWith('|---|'));
  assert.ok(separator > 0, 'the block has no table');
  const rows = [];
  for (const line of lines.slice(separator + 1)) {
    if (!line.startsWith('|')) break;
    rows.push(line);
  }
  const tableValues = rows.map((row) => row.match(/^\| `([a-z_]+)` \|/)?.[1]);
  assert.deepEqual(tableValues, OUTCOMES, 'the table rows do not define exactly the five outcomes, in order');

  const fences = [...block.matchAll(/```yaml\n([\s\S]*?)```/g)].map((match) => match[1]);
  assert.equal(fences.length, 1, `the block should hold one yaml fence, found ${fences.length}`);
  const parsed = yamlLib.load(fences[0]);
  assert.deepEqual(Object.keys(parsed?.check ?? {}), CHECK_FIELDS, 'the fence\'s check object does not have exactly the four record fields');
  assert.equal(parsed.check.outcome, 'not_checked', 'the fence should show the default outcome, not_checked');
  const enumComment = fences[0].match(/^\s*outcome:\s*\S+\s*#\s*(.+)$/m)?.[1];
  assert.ok(enumComment, 'the fence\'s outcome line has no comment listing the values');
  assert.deepEqual(enumComment.split('|').map((value) => value.trim()), OUTCOMES, 'the fence\'s outcome comment does not list exactly the five outcomes, in order');
});

const SKILL_FILES = SKILLS.flatMap((id) => [join(REPO_ROOT, 'skills', id, 'SKILL.md'), join(REPO_ROOT, 'skills', id, 'references', 'EXAMPLES.md')])
  .filter((candidate) => existsSync(candidate));
const relative = (file) => file.slice(REPO_ROOT.length + 1);

test('every outcome written in either skill, in any fence or in prose, is one of the five', () => {
  let seen = 0;
  for (const file of SKILL_FILES) {
    const text = readFileSync(file, 'utf8');
    // A key named exactly `outcome` (not `expected_outcome`), quoted or not, its value on the same
    // line. Hyphens are part of the value, so `absent-confirmed` is read whole, not as `absent`.
    for (const [, value] of text.matchAll(/(?<![A-Za-z_])["'`]?outcome["'`]?[ \t]*:[ \t]*["'`]?([A-Za-z_-]+)/g)) {
      seen += 1;
      assert.ok(OUTCOMES.includes(value), `${relative(file)} uses outcome "${value}", which is not one of ${OUTCOMES.join(', ')}`);
    }
  }
  assert.ok(seen >= 14, `expected at least 14 outcome values across the two skills, saw ${seen}; is the scan still reading them?`);
});

test('every check object in a yaml or jsonl example has exactly the four fields', () => {
  let checks = 0;
  const visit = (node, file) => {
    if (Array.isArray(node)) return node.forEach((item) => visit(item, file));
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'check' && value !== null && typeof value === 'object') {
        checks += 1;
        assert.deepEqual(Object.keys(value), CHECK_FIELDS, `${relative(file)} has a check object with fields ${Object.keys(value).join(', ')}`);
      }
      visit(value, file);
    }
  };
  for (const file of SKILL_FILES) {
    const text = readFileSync(file, 'utf8');
    // A fence inside a list item is indented; strip the opener's own indent from its body.
    for (const [, indent, tag, rawBody] of text.matchAll(/^( *)```(yaml|jsonl)\n([\s\S]*?)^ *```/gm)) {
      const body = rawBody.split('\n').map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n');
      if (tag === 'yaml') visit(yamlLib.load(body), file);
      else body.split('\n').filter((line) => line.trim()).forEach((line) => visit(JSON.parse(line), file));
    }
  }
  assert.ok(checks >= 9, `expected at least 9 check objects in the examples, saw ${checks}; is the scan still reading them?`);
});
