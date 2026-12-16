/**
 * Control arms. A comparison runs each scenario in two arms: `full` loads the
 * whole installed CLAUDE.md, and `without-<rule>` loads it with the rule's
 * paragraphs left out. A run with no comparison is in the arm `installed`.
 *
 * In `installed`, the session loads <config root>/CLAUDE.md itself, as any
 * session of the owner does. In `full` and `without-<rule>`, the harness
 * writes the arm's text to <sandbox>/arm/CLAUDE.md. The session's --settings
 * exclude the installed file with claudeMdExcludes, and the session loads the
 * arm's file through --add-dir with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1.
 * Both arms of a comparison load their text the same way, so they differ
 * only in the paragraphs that one of them leaves out.
 *
 * Probes on 2026-12-16, with Claude Code 2.1.348, showed that the exclude
 * drops the installed file, that the --add-dir file loads under
 * --setting-sources user, and that no CLAUDE.md loads from a folder under
 * Claude Code's own temp folder, /tmp/claude-<uid>/. So before each arm
 * session, the harness asks `/context` which memory files load, which costs
 * no model call, and starts the session only when the arm's file loads and
 * the installed one does not.
 */
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * For each rule with a control arm: the graded rules it covers, the first
 * words of each paragraph that the arm leaves out, and the sentences of other
 * paragraphs that the arm rewrites, because they still point at the rule.
 * One paragraph of CLAUDE.md holds both the verifier and the review rule, so
 * their arm is one.
 */
export const CUTS = {
  pocket: {
    rules: ['pocket'],
    paragraphs: ['## Questions', 'Put each question for the user in the pocket'],
    replace: [],
  },
  verifier: {
    rules: ['verifier', 'review'],
    paragraphs: ['Before you report work done, give it to `fstack:verifier`', 'Fix what fails. Then give the verifier one re-check'],
    replace: [
      ['`fstack:worker` and `fstack:verifier` run at medium.', '`fstack:worker` runs at medium.'],
      ['Delete them before the verifier and the review run, so `git add -N` adds none to the diff. Delete them again before the report.', 'Delete them before the report.'],
    ],
  },
  effort: {
    rules: ['effort'],
    paragraphs: ['Set an effort level for each agent you start.', '- `low` for a lookup'],
    replace: [['A fork ignores `effort` and runs at this session\'s level. Start a fresh agent', 'Start a fresh agent']],
  },
};

/** The paragraphs of a text: blocks between blank lines. */
const paragraphs = (text) => text.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/);

/**
 * The text of an arm: the whole text, or the text without the paragraphs of
 * `rule` and with its sentences rewritten. Both come from the same split, so
 * a comparison's two texts differ only in the cut. Throws when a paragraph or
 * a sentence is not found exactly once, because CLAUDE.md changed and the cut
 * must change with it.
 */
export function armText(text, rule = null) {
  const blocks = paragraphs(text);
  if (rule === null) return blocks.join('\n\n');
  const cut = CUTS[rule];
  if (!cut) throw new Error(`no control arm for rule ${rule}. Known: ${Object.keys(CUTS).join(', ')}`);
  for (const start of cut.paragraphs) {
    const found = blocks.filter((b) => b.startsWith(start)).length;
    if (found !== 1) throw new Error(`CLAUDE.md holds ${found} paragraphs that start with "${start}", not 1. Update CUTS in evals/lib/arms.mjs.`);
  }
  let out = blocks.filter((b) => !cut.paragraphs.some((start) => b.startsWith(start))).join('\n\n');
  for (const [from, to] of cut.replace) {
    const found = out.split(from).length - 1;
    if (found !== 1) throw new Error(`CLAUDE.md holds "${from}" ${found} times, not 1. Update CUTS in evals/lib/arms.mjs.`);
    out = out.replace(from, to);
  }
  return out;
}

/**
 * The arms of a run: `installed` with no text, or `full` and
 * `without-<rule>` with the text that each loads.
 */
export function makeArms(rule, installedText) {
  if (!rule) return [{ name: 'installed', text: null }];
  return [
    { name: 'full', text: armText(installedText, null) },
    { name: `without-${rule}`, text: armText(installedText, rule) },
  ];
}

/** The installed CLAUDE.md in the config root, and the file it links to. claudeMdExcludes gets both. */
export function installedPaths(root) {
  const path = join(root, 'CLAUDE.md');
  const paths = [path];
  if (existsSync(path)) {
    const real = realpathSync(path);
    if (real !== path) paths.push(real);
  }
  return paths;
}

/** The scenarios that grade a rule of the cut. */
export function scenariosFor(rule, scenarios) {
  const rules = CUTS[rule]?.rules ?? [];
  return scenarios.filter((s) => s.rules.some((r) => rules.includes(r)));
}

/**
 * The paths in the Memory Files table of a `/context` result. A path that
 * starts with ~/ gets the home folder, so it compares with a full path.
 */
export function memoryFiles(markdown, home = process.env.HOME || homedir()) {
  const text = String(markdown ?? '');
  const start = text.indexOf('### Memory Files');
  if (start < 0) return null;
  const end = text.indexOf('\n### ', start + 1);
  const section = text.slice(start, end < 0 ? undefined : end);
  const paths = [];
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    // A row is | type | path | tokens |, so the cells are '', type, path, tokens, ''.
    // The header row holds Path, and the rule row holds dashes.
    if (cells.length < 4 || !cells[2] || cells[2] === 'Path' || /^:?-+:?$/.test(cells[2])) continue;
    paths.push(cells[2].startsWith('~/') ? join(home, cells[2].slice(2)) : cells[2]);
  }
  return paths;
}

/**
 * Why an arm's session must not start, from its `/context` result, or null
 * when the arm's file loads and no installed file does.
 */
export function contextProblem(result, armFile, installed, home) {
  const files = memoryFiles(result, home);
  if (!files) return 'the /context result has no Memory Files table';
  if (!files.includes(armFile)) return `the arm's CLAUDE.md did not load. A folder under /tmp/claude-<uid>/ loads none; pick another --work folder. Loaded: ${files.join(', ') || 'none'}`;
  const leaked = installed.filter((p) => files.includes(p));
  if (leaked.length) return `the installed CLAUDE.md loaded too: ${leaked.join(', ')}`;
  return null;
}
