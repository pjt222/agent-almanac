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
//      references/EXAMPLES.md (inline code in prose, yaml, json, jsonl or Python) is one of the
//      five, read to the end of its value (a YAML value ends at a comma, a closing brace or a
//      comment, so text after one of those is not read); and every `check` object in those files has exactly
//      the four fields, with as many parsed check objects as `check` keys in the text, so a
//      check moved into a fence the test cannot parse is reported rather than skipped. A receipt's
//      `witness_check` (#1156) is a check object too, and is held to the same four fields.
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
const CHECK_KEYS = ['check', 'witness_check']; // a receipt's witness_check has check's four fields (#1156)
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

// Each spelling of a key named exactly `outcome`, read to the end of its value, so a value with
// anything appended (`absent2`, `verified by actor`, `verified.late`) is read whole.
const OUTCOME_PATTERNS = [
  /`outcome:[ \t]*([^`\n]*)`/g, // inline code in prose: `outcome: absent`
  /"outcome"[ \t]*:[ \t]*"([^"\n]*)"/g, // JSON, and Python dict literals
  /'outcome'[ \t]*:[ \t]*'([^'\n]*)'/g,
  /(?<![A-Za-z_"'`])outcome:[ \t]*([^\n,}#]*)/g, // YAML, block or flow; stops at , } or a comment
];

test('every outcome written in either skill, in any fence or in prose, is one of the five', () => {
  let seen = 0;
  for (const file of SKILL_FILES) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of OUTCOME_PATTERNS) {
      for (const [, raw] of text.matchAll(pattern)) {
        const value = raw.trim().replace(/^["']|["']$/g, '');
        seen += 1;
        assert.ok(OUTCOMES.includes(value), `${relative(file)} uses outcome "${value}", which is not one of ${OUTCOMES.join(', ')}`);
      }
    }
  }
  assert.ok(seen >= 23, `expected at least 23 outcome values across the two skills, saw ${seen}; is the scan still reading them?`);
});

// Every fence in a file, with its tag and its body dedented by the opener's own indent (a fence
// inside a list item is indented).
function fencesOf(text) {
  return [...text.matchAll(/^( *)```([A-Za-z0-9_-]*)\n([\s\S]*?)^ *```/gm)].map(([, indent, tag, rawBody]) => ({
    tag,
    body: rawBody.split('\n').map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n'),
  }));
}

// The keys of every check object (`check` or `witness_check`) in one fence, by language; null for a language with none.
function checkObjectsIn({ tag, body }) {
  const found = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (CHECK_KEYS.includes(key) && value !== null && typeof value === 'object') found.push(Object.keys(value));
      visit(value);
    }
  };
  if (tag === 'yaml' || tag === 'yml') visit(yamlLib.load(body));
  else if (tag === 'json') visit(JSON.parse(body));
  else if (tag === 'jsonl') body.split('\n').filter((line) => line.trim()).forEach((line) => visit(JSON.parse(line)));
  else if (tag === 'python') {
    // A dict literal: the keys on the lines between `"check": {` and its closing brace line.
    for (const match of body.matchAll(/["'](?:witness_)?check["'][ \t]*:[ \t]*\{[ \t]*\n([\s\S]*?)^[ \t]*\},?[ \t]*$/gm)) {
      found.push([...match[1].matchAll(/^[ \t]*["'](\w+)["'][ \t]*:/gm)].map((key) => key[1]));
    }
  }
  return found;
}

// `check` and `witness_check` keys as text: a YAML block key, a YAML flow or JSON key followed by `{`.
const CHECK_KEY_PATTERNS = [/^[ \t]*(?:witness_)?check:[ \t]*$/gm, /(?<![A-Za-z_"'`])(?:witness_)?check:[ \t]*\{/g, /["'](?:witness_)?check["'][ \t]*:[ \t]*\{/g];

test('every check object in either skill has exactly the four fields, and none is out of reach', () => {
  let parsed = 0;
  for (const file of SKILL_FILES) {
    for (const fence of fencesOf(readFileSync(file, 'utf8'))) {
      const objects = checkObjectsIn(fence);
      const keysInText = CHECK_KEY_PATTERNS.reduce((total, pattern) => total + [...fence.body.matchAll(pattern)].length, 0);
      assert.equal(objects.length, keysInText, `${relative(file)}: a \`${fence.tag || 'untagged'}\` fence has ${keysInText} check key(s) in its text but ${objects.length} parsed check object(s)`);
      for (const keys of objects) {
        parsed += 1;
        assert.deepEqual(keys, CHECK_FIELDS, `${relative(file)} has a check object with fields ${keys.join(', ')}`);
      }
    }
  }
  assert.ok(parsed >= 15, `expected at least 15 check objects in the two skills, saw ${parsed}; is the scan still reading them?`);
});
