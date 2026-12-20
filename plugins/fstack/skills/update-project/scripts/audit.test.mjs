import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { AFFECTED_TEMPLATES, LAYOUT_TEMPLATES, MERGE_HOOK, NEW_PROJECT_TEMPLATES, PROJECT_OWNED, audit, mergeHookCall, compareVersions, definitionOfDone, designLoopSection, fingerprint, fingerprintIn, format, hasTestRunner, isShell, mergeStyle, moduleNames, oneTestCommand, pluginEnabled, testTitles, withoutComments, withoutFormatting } from './audit.mjs';

// git and the audit run with no global or system config of the developer, such as a core.hooksPath.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

const scratch = mkdtempSync(join(tmpdir(), 'update-project-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
function repo() {
  const dir = join(scratch, `repo-${count++}`);
  mkdirSync(dir);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  return dir;
}

function write(dir, file, text) {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
}

/** A fake spec-checks plugin, and a home without global skills. */
function env(over = {}) {
  const plugin = join(scratch, 'spec-checks-plugin');
  write(plugin, '.claude-plugin/plugin.json', JSON.stringify({ version: '0.3.0' }));
  const home = join(scratch, 'home');
  mkdirSync(home, { recursive: true });
  const plugins = '  ❯ backlog@fstack\n    Status: ✔ enabled\n\n  ❯ spec-checks@fstack\n    Status: ✔ enabled\n';
  return { home, openspecVersion: '2.1.0', backlogVersion: '1.57.4', specChecksRoot: plugin, plugins, ...over };
}

const states = (result, part) => Object.fromEntries(result.parts.find((p) => p.name === part).checks.map((c) => [c.id, c.state]));

/** The check of one id in the affected-tests part. */
const affectedCheck = (result, id) => result.parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === id);

/** Rewrites a file of the repo, and fails when the rewrite changes nothing. */
function edit(dir, file, change) {
  const path = join(dir, file);
  const text = readFileSync(path, 'utf8');
  const changed = change(text);
  assert.notEqual(changed, text, `the edit of ${file} changes it`);
  writeFileSync(path, changed);
}

/** A repo laid out as new-project leaves it, with the given vendored version. */
function fullRepo(vendored = '0.3.0') {
  const dir = repo();
  cpSync(join(NEW_PROJECT_TEMPLATES, 'gitignore'), join(dir, '.gitignore'));
  for (const file of ['AGENTS.md', 'CLAUDE.md', 'GLOSSARY.md']) cpSync(join(NEW_PROJECT_TEMPLATES, file), join(dir, file));
  write(dir, 'openspec/config.yaml', 'schema: spec-driven\nskillsScope: project\ncontext: |\n  Domain words live in GLOSSARY.md.\n  Load the skill spec-checks:practice.\n');
  write(dir, '.agents/skills/.openspec-target', 'claude\n');
  write(dir, '.agents/skills/openspec-propose/SKILL.md', '---\nname: openspec-propose\n---\n');
  mkdirSync(join(dir, '.claude/skills'), { recursive: true });
  symlinkSync('../../.agents/skills/openspec-propose', join(dir, '.claude/skills/openspec-propose'));
  write(dir, 'openspec/checks.json', JSON.stringify({ baseRefs: ['main'], baselines: { coverage: 'e2e/coverage/not-yet.txt' } }));
  write(dir, 'e2e/coverage/not-yet.txt', '# header\n');
  write(dir, 'tools/spec-checks/VERSION', `${vendored}\n`);
  cpSync(AFFECTED_TEMPLATES, join(dir, 'scripts'), { recursive: true });
  write(dir, '.claude/settings.json', readFileSync(join(NEW_PROJECT_TEMPLATES, 'settings.json'), 'utf8'));
  write(dir, 'backlog/config.yml', 'remote_operations: false\ndefinition_of_done:\n  - "`node scripts/verify.mjs --affected` passes"\n');
  installHook(dir);
  return dir;
}

/** Installs the merge hook in a repo with the command in the hook's header. */
function installHook(dir) {
  assert.match(readFileSync(MERGE_HOOK, 'utf8'), /^# {3}sh scripts\/verify\/merge-hook\.sh --install$/m);
  execFileSync('sh', ['scripts/verify/merge-hook.sh', '--install'], { cwd: dir, stdio: 'pipe' });
}

test('compareVersions orders by each number', () => {
  assert.equal(compareVersions('2.1.0', '2.1.0'), 0);
  assert.equal(compareVersions('2.0.9', '2.1.0'), -1);
  assert.equal(compareVersions('2.10.0', '2.9.0'), 1);
  assert.equal(compareVersions('2.1.0-beta.1', '2.1.0'), -1);
  assert.equal(compareVersions('v2.1.0', '2.1.0'), 0);
});

test('a disabled plugin is not enabled', () => {
  const list = '  ❯ backlog@fstack\n    Status: ✘ disabled\n\n  ❯ spec-checks@fstack\n    Status: ✔ enabled\n';
  assert.equal(pluginEnabled(list, 'backlog@fstack'), false);
  assert.equal(pluginEnabled(list, 'spec-checks@fstack'), true);
  const tools = Object.fromEntries(audit(repo(), env({ plugins: list })).parts[0].checks.map((c) => [c.id, c]));
  assert.equal(tools['plugin-backlog@fstack'].state, 'missing');
  assert.match(tools['plugin-backlog@fstack'].detail, /disabled/);
});

test('the Definition of Done is read item by item', () => {
  assert.deepEqual(definitionOfDone('definition_of_done:\n  - "lint"\n  - "`x --affected`"\nnext: 1\n'), ['"lint"', '"`x --affected`"']);
  assert.deepEqual(definitionOfDone('definition_of_done:\n- "a"\n'), ['"a"']);
  assert.deepEqual(definitionOfDone('definition_of_done: ["a", "b"]\n'), ['"a"', '"b"']);
  assert.equal(definitionOfDone('labels: []\n'), null);
  assert.deepEqual(definitionOfDone('definition_of_done:\n  # comment\n  - b --affected\n'), ['b --affected']);
});

test('a script that differs only in formatting is the template', () => {
  assert.equal(withoutFormatting('f(a,\n  b,\n)\n'), withoutFormatting('f(a, b)'));
  assert.equal(withoutFormatting('import {\n  a,\n  b,\n} from "x";'), withoutFormatting('import { a, b } from "x";'));
  assert.notEqual(withoutFormatting("log('a b')"), withoutFormatting("log('ab')"));
  const dir = fullRepo();
  const file = join(dir, 'scripts/heavy-lock.mjs');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\n\n'));
  assert.equal(states(audit(dir, env()), 'affected-tests')['file-heavy-lock.mjs'], 'ok');
});

test('the quotes of a string and the parentheses of a return are formatting', () => {
  assert.equal(withoutFormatting('f("a", "\\n")'), withoutFormatting("f('a', '\\n')"));
  assert.notEqual(withoutFormatting('f("a b")'), withoutFormatting("f('ab')"));
  // A string with a quote in it keeps its form.
  assert.notEqual(withoutFormatting(`f("it's")`), withoutFormatting(`f('it\\'s')`));
  // Quotes in a comment are no string.
  assert.notEqual(withoutFormatting('// say "a"'), withoutFormatting("// say 'a'"));
  assert.equal(withoutFormatting('return (\n  a |\n  b\n);'), withoutFormatting('return a | b;'));
  assert.equal(withoutFormatting('{ return (a) }'), withoutFormatting('{ return a }'));
  assert.notEqual(withoutFormatting('return (a) + b;'), withoutFormatting('return a + b;'));
});

/**
 * A copy as Prettier's defaults write it: each string without a quote in it
 * in double quotes, and a long return in parentheses on lines of its own.
 */
function prettierStyle(text) {
  return text
    .split('\n')
    .map((line) => (/^\s*(?:\*|\/\/|\/\*)/.test(line) ? line : line.replace(/'((?:[^'"\\\n]|\\[^'"\n])*)'/g, '"$1"')))
    .join('\n')
    .replace(/^( *)return ([^;\n]{30,});$/gm, '$1return (\n$1  $2\n$1);');
}

test('a copy formatted by Prettier is the template', () => {
  const dir = fullRepo();
  projectsLayout(dir);
  for (const file of ['heavy-lock.mjs', 'verify/affected.mjs']) {
    edit(dir, `scripts/${file}`, (text) => {
      const pretty = prettierStyle(text);
      assert.match(pretty, /^export const \w+ = "|^import .* from "/m, file);
      assert.match(pretty, /return \(\n/, file);
      return pretty;
    });
  }
  const result = audit(dir, env());
  assert.equal(affectedCheck(result, 'file-heavy-lock.mjs').detail, 'scripts/heavy-lock.mjs is the template, formatted');
  assert.equal(affectedCheck(result, 'file-verify/affected.mjs').state, 'ok');
  assert.match(format(result), /No gaps/);
});

test('the merge style is read from the agent files', () => {
  assert.equal(mergeStyle(readFileSync(join(NEW_PROJECT_TEMPLATES, 'AGENTS.md'), 'utf8')), 'local');
  assert.equal(mergeStyle('Task branches merge through pull requests.'), 'pr');
  assert.equal(mergeStyle('One change goes in one pull request.'), null);
  assert.equal(mergeStyle('Task branches are merged locally into main.'), 'local');
  assert.equal(mergeStyle('Branches merge through pull requests. Never merge locally.'), 'pr');
  assert.equal(mergeStyle('Work is merged via PRs.'), 'pr');
  assert.equal(mergeStyle('Branches merge locally. Branches merge through pull requests.'), null);
  for (const text of ['Never merge locally. Merge through pull requests.', 'Do not merge locally; merge through pull requests instead.', 'Branches merge through GitHub pull requests.', 'Nobody merges locally. Merge through PRs.']) {
    assert.equal(mergeStyle(text), 'pr', text);
  }
  for (const text of ["Don't merge via PRs. Merge locally into main.", 'Never merge via PRs; we merge locally.', 'Merge locally, not through pull requests.', 'Merge it locally, never via PRs.', 'Merge locally. No merge through pull requests.']) {
    assert.equal(mergeStyle(text), 'local', text);
  }
});

test('each base ref fits how branches merge', () => {
  const dir = fullRepo();
  const base = (result) => [states(result, 'spec-checks')['base-ref'], states(result, 'affected-tests')['base-ref']];
  assert.deepEqual(base(audit(dir, env())), ['ok', 'ok']);

  // A release branch that comes first.
  write(dir, 'openspec/checks.json', JSON.stringify({ baseRefs: ['release/2', 'main'], baselines: {} }));
  assert.equal(states(audit(dir, env()), 'spec-checks')['base-ref'], 'ok');

  // Local merges, with the bases of a pull-request project.
  write(dir, 'openspec/checks.json', JSON.stringify({ baselines: {} }));
  const verify = join(dir, 'scripts/verify.mjs');
  writeFileSync(verify, readFileSync(verify, 'utf8').replace("base: 'main'", "base: 'origin/main'"));
  const local = audit(dir, env());
  assert.deepEqual(base(local), ['differs', 'differs']);
  assert.match(local.parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'base-ref').detail, /merge locally, so it should compare with main/);

  // A project that merges through pull requests compares with origin/main.
  writeFileSync(join(dir, 'AGENTS.md'), 'Branches merge through pull requests.\n');
  assert.deepEqual(base(audit(dir, env())), ['ok', 'ok']);

  // Agent files that do not say how branches merge.
  writeFileSync(join(dir, 'AGENTS.md'), 'One change goes in one pull request.\n');
  const silent = audit(dir, env());
  assert.deepEqual(base(silent), ['info', 'info']);
  assert.equal(states(silent, 'agent-files')['rule-merges'], 'missing');
});

test('an OpenSpec rule without the practice name is one gap, not two', () => {
  const dir = fullRepo();
  writeFileSync(join(dir, 'AGENTS.md'), readFileSync(join(dir, 'AGENTS.md'), 'utf8').replaceAll('spec-checks:practice', 'the practice'));
  const agent = states(audit(dir, env()), 'agent-files');
  assert.equal(agent['rule-openspec'], 'ok');
  assert.equal(agent['rule-practice'], 'missing');
});

test('rules are read against CONTEXT.md when it holds the words', () => {
  const dir = repo();
  write(dir, 'CONTEXT.md', '# Words\n');
  write(dir, 'CLAUDE.md', '`CONTEXT.md` is the binding domain language.\n');
  write(dir, 'openspec/config.yaml', 'context: |\n  Words live in CONTEXT.md.\n');
  const result = audit(dir, env());
  assert.equal(states(result, 'agent-files')['rule-words'], 'ok');
  assert.equal(states(result, 'openspec')['context-glossary'], 'ok');
});

test('a folder that is no git repo has no parts', () => {
  const dir = join(scratch, 'plain');
  mkdirSync(dir);
  const result = audit(dir, env());
  assert.equal(result.git, false);
  assert.match(format(result), /not a git repo/);
  const cli = spawnSync(process.execPath, [join(import.meta.dirname, 'audit.mjs'), dir]);
  assert.equal(cli.status, 1);
});

test('an empty repo misses every part', () => {
  const result = audit(repo(), env());
  for (const part of ['agent-files', 'gitignore', 'openspec', 'spec-checks', 'affected-tests', 'backlog']) {
    assert.ok(result.parts.find((p) => p.name === part).gaps > 0, part);
  }
  assert.equal(states(result, 'agent-files')['agents-md'], 'missing');
  assert.equal(states(result, 'openspec').openspec, 'missing');
});

test('a repo laid out as new-project leaves it has no gaps', () => {
  const result = audit(fullRepo(), env());
  const gaps = result.parts.flatMap((p) => p.checks.filter((c) => ['missing', 'old', 'differs'].includes(c.state)).map((c) => `${p.name}/${c.id}: ${c.detail}`));
  assert.deepEqual(gaps, []);
  assert.match(format(result), /No gaps/);
});

test('an older vendored CLI and an edited script are old', () => {
  const dir = fullRepo('0.2.0');
  writeFileSync(join(dir, 'scripts/heavy-lock.mjs'), '// edited\n');
  writeFileSync(join(dir, 'scripts/verify.mjs'), '// CONFIG edited, with --list\n');
  const result = audit(dir, env());
  assert.equal(states(result, 'spec-checks').vendored, 'old');
  const affected = states(result, 'affected-tests');
  assert.equal(affected['file-heavy-lock.mjs'], 'old');
  assert.equal(affected['file-verify.mjs'], 'old');
  assert.match(affectedCheck(result, 'file-verify.mjs').detail, /has no fstack template line/);
  assert.equal(affected.list, 'ok');
  assert.equal(affected['runs-from'], 'ok');
});

test('a repo without the protected-config check misses it', () => {
  const dir = fullRepo();
  for (const file of ['protected-configs.mjs', 'protected-configs.test.mjs', 'protected-configs.txt', 'config-approvals.txt']) rmSync(join(dir, 'scripts/verify', file));
  rmSync(join(dir, '.claude/settings.json'));
  edit(dir, 'AGENTS.md', (text) => text.replace(/## Protected configs\n[^]*?(?=\n## )/, ''));
  const result = audit(dir, env());
  const affected = states(result, 'affected-tests');
  for (const id of ['protected-configs', 'ask-rule', 'file-verify/protected-configs.mjs', 'file-verify/protected-configs.test.mjs', 'file-verify/protected-configs.txt', 'file-verify/config-approvals.txt']) {
    assert.equal(affected[id], 'missing', id);
  }
  assert.match(affectedCheck(result, 'protected-configs').detail, /can loosen a lint, format or compiler config unseen/);
  assert.equal(states(result, 'agent-files')['rule-config-approvals'], 'missing');
});

test('a repo without the frozen-test check misses it', () => {
  const dir = fullRepo();
  assert.equal(states(audit(dir, env()), 'affected-tests')['frozen-tests'], 'ok');
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-frozen-tests'], 'ok');
  for (const file of ['frozen-tests.mjs', 'frozen-tests.test.mjs']) rmSync(join(dir, 'scripts/verify', file));
  edit(dir, 'scripts/verify.mjs', (text) => text.replace(/^import \{ checkFrozenTests, describeFrozen \} from '\.\/verify\/frozen-tests\.mjs';\n/m, ''));
  edit(dir, 'scripts/verify/protected-configs.txt', (text) => text.replace(/^scripts\/verify\/frozen-tests\.mjs\n/m, ''));
  edit(dir, 'AGENTS.md', (text) => text.replace(/## Frozen tests\n[^]*?(?=\n## )/, ''));
  const result = audit(dir, env());
  const affected = states(result, 'affected-tests');
  for (const id of ['frozen-tests', 'file-verify/frozen-tests.mjs', 'file-verify/frozen-tests.test.mjs', 'verify-protected']) {
    assert.equal(affected[id], 'missing', id);
  }
  assert.equal(affected['file-verify.mjs'], 'old');
  assert.match(affectedCheck(result, 'frozen-tests').detail, /can change a test after its red step/);
  assert.match(affectedCheck(result, 'verify-protected').detail, /scripts\/verify\/frozen-tests\.mjs/);
  assert.equal(states(result, 'agent-files')['rule-frozen-tests'], 'missing');
});

test('a verify.mjs that names the frozen-test check only in a comment does not run it', () => {
  const dir = fullRepo();
  edit(dir, 'scripts/verify.mjs', (text) =>
    text.replace("import { checkFrozenTests, describeFrozen } from './verify/frozen-tests.mjs';", "// import { checkFrozenTests, describeFrozen } from './verify/frozen-tests.mjs';"),
  );
  assert.equal(states(audit(dir, env()), 'affected-tests')['frozen-tests'], 'missing');
});

test('a verify.mjs that names the check only in a comment does not run it', () => {
  const dir = fullRepo();
  edit(dir, 'scripts/verify.mjs', (text) =>
    text
      .replace("await import('./verify/protected-configs.mjs')", 'null')
      .replace(/\nasync function loadGuard[^]*?\n}\n/, "\n// Once: import('./verify/protected-configs.mjs') ran here.\n"));
  const result = audit(dir, env());
  assert.equal(states(result, 'affected-tests')['protected-configs'], 'missing');
});

test('AGENTS.md without the merge hook misses the rule on the check before a merge', () => {
  const dir = fullRepo();
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-config-merge'], 'ok');
  edit(dir, 'AGENTS.md', (text) => text.replace(/^.*merge-hook\.sh.*\n/gm, ''));
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-config-merge'], 'missing');
});

test('AGENTS.md that keeps the check by hand before a merge has the rule too', () => {
  const dir = fullRepo();
  edit(dir, 'AGENTS.md', (text) =>
    text.replace(/^.*merge-hook\.sh.*\n/gm, '').replace('## Protected configs\n', '## Protected configs\n\n- Before each `git merge`, the session that merges runs `node scripts/verify/protected-configs.mjs --branch <branch>` in the main checkout.\n'),
  );
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-config-merge'], 'ok');
});

test('a clone without the merge hook misses it, and an older, a foreign or a skipped hook is a gap too', () => {
  const dir = fullRepo();
  const hook = join(dir, '.git/hooks/prepare-commit-msg');
  const state = () => affectedCheck(audit(dir, env()), 'merge-hook');
  assert.equal(state().state, 'ok');
  rmSync(hook);
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /no merge hook.*Its next verify installs it, or run `sh scripts\/verify\/merge-hook\.sh --install`/);
  installHook(dir);
  chmodSync(hook, 0o644);
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /not executable/);
  chmodSync(hook, 0o755);
  writeFileSync(hook, readFileSync(MERGE_HOOK, 'utf8').replace('merge hook: checks the merge', 'merge hook: checked the merge'));
  assert.equal(state().state, 'old');
  writeFileSync(hook, '#!/bin/sh\nexec commitizen-hook "$@"\n');
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /another tool's.*moves it to prepare-commit-msg\.project beside it/);
  writeFileSync(hook, '#!/bin/sh\n. "$(dirname "$0")/husky.sh"\n');
  assert.equal(state().state, 'differs');
  assert.match(state().detail, /reads its own path or name.*moves nothing and installs nothing/);
  writeFileSync(hook, '#!/bin/sh\nexec commitizen-hook "$@"\n');
  writeFileSync(`${hook}.project`, '#!/bin/sh\n');
  assert.equal(state().state, 'differs');
  assert.match(state().detail, /prepare-commit-msg\.project, which exists/);
  rmSync(`${hook}.project`);
  rmSync(hook);
  symlinkSync('../../tools/hook.sh', hook);
  assert.equal(state().state, 'differs');
  assert.match(state().detail, /symbolic link/);
  rmSync(hook);
  installHook(dir);
  assert.equal(state().state, 'ok');
});

test('the installed merge hook is compared with the copy that verify installs, not with the template', () => {
  const dir = fullRepo();
  const hook = join(dir, '.git/hooks/prepare-commit-msg');
  const state = () => affectedCheck(audit(dir, env()), 'merge-hook');
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: gitEnv });
  // A project's copy from before the newest template, installed and committed on the base.
  const older = readFileSync(MERGE_HOOK, 'utf8').replace(/^# fstack template .*\n/m, '');
  writeFileSync(join(dir, 'scripts/verify/merge-hook.sh'), older);
  git('add', '-A');
  git('commit', '-q', '-m', 'Set up the project');
  writeFileSync(hook, older);
  assert.equal(state().state, 'ok', state().detail);
  // The template's copy is not the one that verify installs.
  writeFileSync(hook, readFileSync(MERGE_HOOK, 'utf8'));
  assert.equal(state().state, 'old');
  assert.match(state().detail, /another copy of the merge hook than main:scripts\/verify\/merge-hook\.sh, which the clone installs\. Its next verify installs it/);
  // The base's copy decides, not the working tree's.
  writeFileSync(hook, older);
  writeFileSync(join(dir, 'scripts/verify/merge-hook.sh'), readFileSync(MERGE_HOOK, 'utf8'));
  assert.equal(state().state, 'ok', state().detail);
  // The copy of CONFIG.base, as verify.mjs names it.
  git('switch', '-q', '-c', 'trunk');
  edit(dir, 'scripts/verify.mjs', (text) => text.replace("base: 'main',", "base: 'trunk',"));
  git('add', '-A');
  git('commit', '-q', '-m', 'Take the new hook on trunk');
  assert.equal(state().state, 'old');
  assert.match(state().detail, /than trunk:scripts\/verify\/merge-hook\.sh/);
  writeFileSync(hook, readFileSync(MERGE_HOOK, 'utf8'));
  assert.equal(state().state, 'ok', state().detail);
  // The project's own copy is the file check's to judge.
  assert.equal(affectedCheck(audit(dir, env()), 'file-verify/merge-hook.sh').state, 'ok');
});

test('with core.hooksPath set, the merge hook needs a hook there that calls it, and the list must protect that hook', () => {
  const dir = fullRepo();
  const state = () => affectedCheck(audit(dir, env()), 'merge-hook');
  execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: dir });
  assert.equal(state().state, 'differs');
  assert.match(state().detail, /core\.hooksPath sends git to \.husky\/_ for its hooks, and no prepare-commit-msg hook there calls the merge hook/);
  write(dir, '.husky/prepare-commit-msg', `npx commitizen\n${mergeHookCall()}\n`);
  assert.equal(state().state, 'ok');
  assert.match(state().detail, /runs from \.husky\/prepare-commit-msg.*The list protects that file/);
  edit(dir, 'scripts/verify/protected-configs.txt', (text) => text.replace(/^\.husky\/prepare-commit-msg\n/m, ''));
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /does not protect it/);
  // A folder outside the repo, which no branch changes.
  const outside = join(scratch, `hooks-${count++}`);
  write(outside, 'prepare-commit-msg', `${mergeHookCall()}\n`);
  execFileSync('git', ['config', 'core.hooksPath', outside], { cwd: dir });
  assert.equal(state().state, 'ok');
  // A path that starts with ~, which git expands.
  const home = join(scratch, `home-${count++}`);
  write(home, 'githooks/prepare-commit-msg', `${mergeHookCall()}\n`);
  execFileSync('git', ['config', 'core.hooksPath', '~/githooks'], { cwd: dir });
  const before = process.env.HOME;
  process.env.HOME = home;
  try {
    assert.equal(state().state, 'ok');
  } finally {
    process.env.HOME = before;
  }
});

test('a clone whose git merge can fast-forward misses merge.ff=false', () => {
  const dir = fullRepo();
  const state = () => affectedCheck(audit(dir, env()), 'merge-ff');
  assert.equal(state().state, 'ok');
  execFileSync('git', ['config', '--unset', 'merge.ff'], { cwd: dir });
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /Its next verify sets it/);
  execFileSync('git', ['config', 'merge.ff', 'only'], { cwd: dir });
  assert.equal(state().state, 'differs');
  execFileSync('git', ['config', 'merge.ff', 'no'], { cwd: dir });
  assert.equal(state().state, 'ok');
  execFileSync('git', ['config', 'merge.ff', 'true'], { cwd: dir });
  assert.equal(state().state, 'differs');
});

test('AGENTS.md without the command for one test misses that rule', () => {
  const dir = fullRepo();
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-one-test'], 'ok');
  edit(dir, 'AGENTS.md', (text) => text.replace(/^.*runs one test alone.*\n/m, ''));
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-one-test'], 'missing');
});

test('AGENTS.md without the word checks misses that rule', () => {
  const dir = fullRepo();
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-word-checks'], 'ok');
  edit(dir, 'AGENTS.md', (text) => text.replace(/^.*propose one exact term.*\n/m, ''));
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-word-checks'], 'missing');
});

test('AGENTS.md without the rule on what the glossary holds misses that rule', () => {
  const dir = fullRepo();
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-glossary-content'], 'ok');
  edit(dir, 'AGENTS.md', (text) => text.replace(/^.*general programming terms.*\n/m, ''));
  assert.equal(states(audit(dir, env()), 'agent-files')['rule-glossary-content'], 'missing');
});

test('oneTestCommand reads a list item that names a command before the words', () => {
  assert.equal(oneTestCommand("- `pnpm vitest run <file> -t '<name>'` runs one test alone."), 'named');
  assert.equal(oneTestCommand('- `pnpm vitest run <file>` and `pnpm playwright test <file>` run one test alone.'), 'named');
  assert.equal(oneTestCommand('* `node --test --test-name-pattern <name> <file>` runs one unit test alone.'), 'named');
  assert.equal(oneTestCommand('1. `pnpm playwright test <file> -g <title>` Runs one end to end test alone.'), 'named');
  assert.equal(oneTestCommand('- `<one-test command>` runs one test alone. The red step of `spec-checks:practice` uses it.'), 'placeholder');
  assert.equal(oneTestCommand('- The test runner runs one test alone.'), null);
  assert.equal(oneTestCommand('- Run it. `x` is a word.\n- It runs one test alone.'), null);
  assert.equal(oneTestCommand('It adds `scripts/verify.mjs`, and the command that runs one test alone.'), null);
  assert.equal(oneTestCommand(''), null);
});

test('the placeholder for one test is a gap only once the repo has a test runner', () => {
  const placeholder = () => {
    const dir = fullRepo();
    return [dir, () => states(audit(dir, env()), 'agent-files')['rule-one-test']];
  };

  const [adapters, adaptersState] = placeholder();
  write(adapters, 'openspec/checks.json', JSON.stringify({ baseRefs: ['main'], baselines: { coverage: 'e2e/coverage/not-yet.txt' }, coverage: { adapters: [{ kind: 'vitest', roots: ['src'] }] } }));
  assert.equal(adaptersState(), 'missing');
  edit(adapters, 'AGENTS.md', (text) => text.replace('`<one-test command>`', "`pnpm vitest run <file> -t '<name>'`"));
  assert.equal(adaptersState(), 'ok');

  const [script, scriptState] = placeholder();
  write(script, 'package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
  assert.equal(scriptState(), 'missing');

  const [npmDefault, npmDefaultState] = placeholder();
  write(npmDefault, 'package.json', JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.equal(npmDefaultState(), 'ok');
});

test('hasTestRunner reads a JSON file that holds no object as no runner', () => {
  const dir = fullRepo();
  write(dir, 'package.json', 'null');
  write(dir, 'openspec/checks.json', 'null');
  assert.equal(hasTestRunner(dir), false);
  write(dir, 'package.json', '{ broken');
  assert.equal(hasTestRunner(dir), false);
});

test('the default list protects the configs of a pnpm and turbo repo, and the guard', async () => {
  const { parseList, protectionOf } = await import(pathToFileURL(join(AFFECTED_TEMPLATES, 'verify/protected-configs.mjs')).href);
  const list = parseList(readFileSync(join(AFFECTED_TEMPLATES, 'verify/protected-configs.txt'), 'utf8'));
  for (const path of ['eslint.config.mjs', 'apps/web/eslint.config.base.mjs', '.eslintrc.json', '.prettierrc', 'prettier.config.mjs', '.editorconfig', '.gitignore', 'tsconfig.json', 'apps/web/tsconfig.build.json', 'packages/typescript-config/base.json', 'packages/eslint-config/base.js', 'scripts/verify.mjs', 'scripts/verify/protected-configs.mjs', 'scripts/verify/protected-configs.txt', 'scripts/heavy-lock.mjs', 'scripts/verify/record.mjs', 'tools/spec-checks/bin/spec-checks', 'tools/spec-checks/lib/coverage.mjs', 'tools/spec-checks/lib/view/server.mjs', 'tools/spec-checks/VERSION']) {
    assert.deepEqual(protectionOf(list, path), { keys: [] }, path);
  }
  assert.deepEqual(protectionOf(list, 'openspec/checks.json').keys, ['baseRefs', 'checks', 'extra']);
  assert.deepEqual(protectionOf(list, 'apps/web/package.json').keys, ['eslintConfig', 'prettier', 'scripts.format', 'scripts.lint', 'scripts.typecheck']);
  for (const path of ['scripts/verify/config-approvals.txt', 'scripts/verify/affected.mjs', 'vitest.config.ts', 'turbo.json', 'docs/tools/spec-checks/x.mjs']) assert.equal(protectionOf(list, path), null, path);
});

test('the protected configs must cover a vendored spec-checks CLI and the keys that turn checks off', () => {
  const dir = fullRepo();
  const state = () => affectedCheck(audit(dir, env()), 'spec-checks-protected');
  // No vendored CLI: no check.
  assert.equal(state(), undefined);
  write(dir, 'tools/spec-checks/bin/spec-checks', '// the CLI\n');
  write(dir, 'tools/spec-checks/lib/cli.mjs', '// the code\n');
  assert.equal(state().state, 'ok');
  const list = readFileSync(join(dir, 'scripts/verify/protected-configs.txt'), 'utf8');
  const without = (line) => {
    assert.match(list, new RegExp(`^${line.replace(/[.*]/g, '\\$&')}$`, 'm'));
    return list.replace(new RegExp(`^${line.replace(/[.*]/g, '\\$&')}$`, 'm'), '');
  };
  const listed = (text) => write(dir, 'scripts/verify/protected-configs.txt', text);
  listed(without('tools/spec-checks/**'));
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /3 file\(s\) under tools\/spec-checks\//);
  // The bin file alone, or a bare name, leaves lib/ open.
  for (const line of ['tools/spec-checks/bin/*', 'spec-checks']) {
    listed(`${without('tools/spec-checks/**')}${line}\n`);
    assert.equal(state().state, 'missing', line);
    assert.match(state().detail, /2 file\(s\) under tools\/spec-checks\//, line);
  }
  // Keys after the folder's glob protect no whole file.
  listed(`${without('tools/spec-checks/**')}tools/spec-checks/** version\n`);
  assert.equal(state().state, 'missing');
  // The keys of openspec/checks.json: all three, or the whole file.
  const keysLine = 'openspec/checks.json checks extra baseRefs';
  listed(without(keysLine));
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /the keys checks, extra, baseRefs of openspec\/checks\.json/);
  listed(`${without(keysLine)}openspec/checks.json checks\n`);
  assert.match(state().detail, /the keys extra, baseRefs of openspec\/checks\.json/);
  // A list from before baseRefs was protected.
  listed(`${without(keysLine)}openspec/checks.json checks extra\n`);
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /the keys baseRefs of openspec\/checks\.json/);
  // The keys may sit on two lines.
  listed(`${without(keysLine)}openspec/checks.json checks extra\nopenspec/checks.json baseRefs\n`);
  assert.equal(state().state, 'ok');
  listed(`${without(keysLine)}openspec/checks.json\n`);
  assert.equal(state().state, 'ok');
  // Without openspec/checks.json, its keys are not asked for.
  listed(without(keysLine));
  rmSync(join(dir, 'openspec/checks.json'));
  assert.equal(state().state, 'ok');
});

test('the protected configs must cover verify, the guard and the modules that verify runs', () => {
  const dir = fullRepo();
  const state = () => affectedCheck(audit(dir, env()), 'verify-protected');
  assert.equal(state().state, 'ok');
  const list = readFileSync(join(dir, 'scripts/verify/protected-configs.txt'), 'utf8');
  const listed = (text) => write(dir, 'scripts/verify/protected-configs.txt', text);
  // A list from before the modules that verify runs were protected.
  listed(list.replace(/^scripts\/heavy-lock\.mjs\n/m, '').replace(/^scripts\/verify\/record\.mjs\n/m, ''));
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /does not protect scripts\/heavy-lock\.mjs, scripts\/verify\/record\.mjs,/);
  // Keys protect no whole file.
  listed(`${list.replace(/^scripts\/heavy-lock\.mjs\n/m, '')}scripts/heavy-lock.mjs version\n`);
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /does not protect scripts\/heavy-lock\.mjs,/);
  // A list from before the merge hook leaves its source open.
  listed(list.replace(/^scripts\/verify\/merge-hook\.sh\n/m, ''));
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /does not protect scripts\/verify\/merge-hook\.sh,/);
  // A glob covers them too.
  listed(`${list.replace(/^scripts\/heavy-lock\.mjs\n/m, '').replace(/^scripts\/verify\/record\.mjs\n/m, '')}scripts/**/*.mjs\n`);
  assert.equal(state().state, 'ok');
  // No list: no check.
  rmSync(join(dir, 'scripts/verify/protected-configs.txt'));
  assert.equal(state(), undefined);
});

test('the protected configs must cover .gitignore, which Prettier reads', () => {
  const dir = fullRepo();
  const state = () => affectedCheck(audit(dir, env()), 'gitignore-protected');
  assert.equal(state().state, 'ok');
  const list = readFileSync(join(dir, 'scripts/verify/protected-configs.txt'), 'utf8');
  const without = list.replace(/^\.gitignore\n/m, '');
  assert.notEqual(without, list, 'the template list holds .gitignore');
  const listed = (text) => write(dir, 'scripts/verify/protected-configs.txt', text);
  // A list from before .gitignore was protected.
  listed(without);
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /does not protect \.gitignore/);
  assert.match(format(audit(dir, env())), /Parts with gaps: affected-tests/);
  // Keys protect no whole file.
  listed(`${without}.gitignore node_modules\n`);
  assert.equal(state().state, 'missing');
  // A root path leaves a package's .gitignore open, which Prettier reads when it runs from the package.
  listed(`${without}/.gitignore\n`);
  assert.equal(state().state, 'missing');
  assert.match(state().detail, /does not protect packages\/a\/\.gitignore,/);
  // A glob covers it too.
  listed(`${without}.git*\n`);
  assert.equal(state().state, 'ok');
  // No list: no check.
  rmSync(join(dir, 'scripts/verify/protected-configs.txt'));
  assert.equal(state(), undefined);
});

test('with the template list, a branch that changes .gitignore waits for the owner', () => {
  const dir = fullRepo();
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: gitEnv }).trim();
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
  };
  // The guard runs from the base, as the session that merges runs it.
  const guard = () => {
    git('switch', '-q', 'main');
    const result = spawnSync('node', ['scripts/verify/protected-configs.mjs', '--branch', 'work'], { cwd: dir, encoding: 'utf8', env: gitEnv });
    git('switch', '-q', 'work');
    return { status: result.status, out: result.stdout + result.stderr };
  };
  commit('Set up the project');
  git('switch', '-q', '-c', 'work');
  // A misformatted file that .gitignore lists is one that Prettier 3 skips, a tracked file too.
  write(dir, 'src/bad.ts', 'const   a=1\n');
  commit('Add bad.ts');
  edit(dir, '.gitignore', (text) => `${text}src/bad.ts\n`);
  commit('Hide bad.ts from the format check');
  assert.equal(git('ls-files', 'src/bad.ts'), 'src/bad.ts', 'bad.ts stays tracked');
  const refused = guard();
  assert.equal(refused.status, 1, refused.out);
  assert.match(refused.out, /\.gitignore: changed, not approved/);
  const hash = git('hash-object', '--', '.gitignore');
  edit(dir, 'scripts/verify/config-approvals.txt', (text) => `${text}${hash} .gitignore 2026-12-16 the owner said yes\n`);
  commit('Approve .gitignore');
  const approved = guard();
  assert.equal(approved.status, 0, approved.out);
});

test('a changed protected-config module is old, and an edited list or approvals file is not', () => {
  const dir = fullRepo();
  edit(dir, 'scripts/verify/protected-configs.mjs', (text) => text.replace("change.verdict = 'refused'", "change.verdict = 'approved'"));
  edit(dir, 'scripts/verify/protected-configs.txt', (text) => `${text}turbo.json\n`);
  edit(dir, 'scripts/verify/config-approvals.txt', (text) => `${text}0123abcd tsconfig.json 2026-12-07 the owner said yes\n`);
  const result = audit(dir, env());
  const affected = states(result, 'affected-tests');
  assert.equal(affected['file-verify/protected-configs.mjs'], 'old');
  assert.match(affectedCheck(result, 'file-verify/protected-configs.mjs').detail, /is an edited copy: it names template [0-9a-f]{12}, the current one/);
  assert.equal(affected['file-verify/protected-configs.txt'], 'ok');
  assert.equal(affected['file-verify/config-approvals.txt'], 'ok');
  assert.equal(affected['protected-configs'], 'ok');
});

test('settings without the ask rule miss it, and settings that hold it among others have it', () => {
  const dir = fullRepo();
  write(dir, '.claude/settings.json', JSON.stringify({ permissions: { ask: ['Bash(git push *)'] } }));
  assert.equal(states(audit(dir, env()), 'affected-tests')['ask-rule'], 'missing');
  const wanted = JSON.parse(readFileSync(join(NEW_PROJECT_TEMPLATES, 'settings.json'), 'utf8')).permissions.ask;
  write(dir, '.claude/settings.json', JSON.stringify({ model: 'x', permissions: { allow: ['Read'], ask: ['Bash(git push *)', ...wanted] } }));
  assert.equal(states(audit(dir, env()), 'affected-tests')['ask-rule'], 'ok');
  write(dir, '.claude/settings.json', '{');
  assert.equal(states(audit(dir, env()), 'affected-tests')['ask-rule'], 'warn');
});

test('a layout without TESTS_RUN_FROM is old', () => {
  const dir = fullRepo();
  const file = join(dir, 'scripts/verify/affected.mjs');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\/\*\*\n \* Where the test runner runs[^]*?TESTS_RUN_FROM = 'package';\n/, ''));
  const result = audit(dir, env());
  const affected = states(result, 'affected-tests');
  assert.equal(affected['runs-from'], 'old');
  assert.equal(affected['file-verify/affected.mjs'], 'old');
  assert.match(affectedCheck(result, 'file-verify/affected.mjs').detail, /lacks its names 'TESTS_RUN_FROM'\./);
});

test('a layout without PROJECTS is old', () => {
  const dir = fullRepo();
  const file = join(dir, 'scripts/verify/affected.mjs');
  const text = readFileSync(file, 'utf8');
  const older = text.replace(/\/\*\*\n \* The test projects of a repository[^]*?\n\/\/ \];\n/, '');
  assert.ok(!/^export const PROJECTS\b/m.test(older), 'the copy lacks PROJECTS');
  writeFileSync(file, older);
  const affected = states(audit(dir, env()), 'affected-tests');
  assert.equal(affected.projects, 'old');
  assert.equal(affected['runs-from'], 'ok');
  assert.equal(affected['file-verify/affected.mjs'], 'old');
});

test('a layout with PROJECTS but without packageOf and runsOf is old, and names them', () => {
  const dir = fullRepo();
  const file = join(dir, 'scripts/verify/affected.mjs');
  const text = readFileSync(file, 'utf8');
  // An older copy with only the PROJECTS line added by hand.
  const older = text.replace(/^export function packageOf\b/m, 'function packageOf').replace(/^export function runsOf\b/m, 'function runsOf');
  assert.ok(older !== text && /^export const PROJECTS\b/m.test(older), 'the copy has PROJECTS and lacks the exports');
  writeFileSync(file, older);
  const check = audit(dir, env()).parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'projects');
  assert.equal(check.state, 'old');
  assert.match(check.detail, /lacks packageOf, runsOf,/);
  writeFileSync(file, text.replace(/^export function runsOf\b/m, 'function runsOf'));
  assert.match(audit(dir, env()).parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'projects').detail, /lacks runsOf,/);
  // The guard imports TEST_FILE too.
  writeFileSync(file, text.replace(/^export const TEST_FILE\b/m, 'const TEST_FILE'));
  assert.match(audit(dir, env()).parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'projects').detail, /lacks TEST_FILE,/);
  // A comment or an indent before a declaration keeps it.
  writeFileSync(file, text.replace(/^export const PROJECTS\b/m, '/* layout */ export const PROJECTS').replace(/^export function runsOf\b/m, '  export function runsOf'));
  assert.equal(audit(dir, env()).parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'projects').state, 'ok');
});

test('each template that new-project copies names its own fingerprint', () => {
  const files = readdirSync(AFFECTED_TEMPLATES, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(AFFECTED_TEMPLATES.length + 1).split(sep).join('/'));
  assert.ok(files.includes('verify/merge-hook.sh') && files.includes('heavy-lock.mjs'), files.join(', '));
  for (const file of files) {
    const text = readFileSync(join(AFFECTED_TEMPLATES, file), 'utf8');
    if (PROJECT_OWNED.includes(file)) {
      // The project's own files carry no line: the audit checks only that they exist.
      assert.equal(fingerprintIn(text), null, file);
      continue;
    }
    // A new template needs a line too. After a change to a template, write the fingerprint that this names in its line.
    assert.notEqual(fingerprintIn(text), null, `${file} has no fstack template line. Add one, with ${fingerprint(text)}.`);
    assert.equal(fingerprintIn(text), fingerprint(text), `the fstack template line of ${file}`);
    // The shell reading takes each line that starts with # as a comment, and trims each line, also in a here-document.
    if (isShell(text)) assert.doesNotMatch(text, /<</, `${file} holds a here-document, which the fingerprint of a shell script misreads. Teach withoutComments() and withoutFormatting() to skip it first.`);
  }
  for (const file of LAYOUT_TEMPLATES) assert.ok(files.includes(file), file);
  const text = readFileSync(join(AFFECTED_TEMPLATES, 'verify/record.test.mjs'), 'utf8');
  assert.notEqual(fingerprint(text.replace('records nothing', 'records none')), fingerprint(text));
  assert.equal(fingerprint(text.replace(/\n/g, '\n\n')), fingerprint(text));
  // A fix to a comment, or to the line itself, keeps the fingerprint.
  for (const [from, to] of [['A braced escape', 'An escape in braces'], ['so no\n * real check', 'so not one\n * real check'], [`fstack template ${fingerprint(text)}`, 'fstack template 0123456789ab']]) {
    assert.ok(text.includes(from), from);
    assert.equal(fingerprint(text.replace(from, to)), fingerprint(text), from);
  }
});

test('the fstack template line is a comment line of its own', () => {
  assert.equal(fingerprintIn(' * fstack template 0123456789ab\n'), '0123456789ab');
  assert.equal(fingerprintIn('// fstack template 0123456789ab\n'), '0123456789ab');
  assert.equal(fingerprintIn("const line = 'fstack template 0123456789ab';\n"), null);
  assert.equal(fingerprintIn(' * fstack template 0123456789abcdef\n'), null);
  assert.equal(fingerprintIn('fstack template 0123456789ab\n'), null);
  assert.equal(fingerprintIn('//\nfstack template 0123456789ab\n'), null);
  // In a shell script it is a # comment, and only there.
  assert.equal(fingerprintIn('#!/bin/sh\n# fstack template 0123456789ab\n'), '0123456789ab');
  assert.equal(fingerprintIn('#!/bin/sh\n  # fstack template 0123456789ab\n'), '0123456789ab');
  assert.equal(fingerprintIn('#!/bin/sh\necho "fstack template 0123456789ab"\n'), null);
  assert.equal(fingerprintIn('#!/bin/sh\n# fstack template 0123456789abcdef\n'), null);
  assert.equal(fingerprintIn('#!/usr/bin/env node\n# fstack template 0123456789ab\n'), null);
});

test('a shell script is one whose shebang names a shell', () => {
  for (const text of ['#!/bin/sh\n', '#!/bin/sh -e\n', '#!/usr/bin/env bash\n', '#!/bin/dash']) assert.equal(isShell(text), true, text);
  for (const text of ['#!/usr/bin/env node\n', '#!/bin/shell\n', '# a note\n#!/bin/sh\n', 'const a = 1;\n', '']) assert.equal(isShell(text), false, text);
});

test('the fingerprint of a shell script reads its code, without its # comments and its indent', () => {
  const text = readFileSync(MERGE_HOOK, 'utf8');
  assert.ok(isShell(text));
  // A change to the code changes the fingerprint: a command, a string, a line break, the shebang.
  for (const [from, to] of [
    ['wait=${MERGE_HOOK_LOCK_WAIT:-10}', 'wait=${MERGE_HOOK_LOCK_WAIT:-20}'],
    ["echo \"merge hook: set pull.ff=only", "echo \"merge hook: set pull.ff = only"],
    ['  install_hook\n  exit\n', '  install_hook; exit\n'],
    ['#!/bin/sh\n', '#!/bin/bash\n'],
  ]) {
    assert.ok(text.includes(from), from);
    assert.notEqual(fingerprint(text.replace(from, to)), fingerprint(text), from);
  }
  // A change to a # comment line, the fstack template line included, to the indent or to the blank lines keeps it.
  for (const [from, to] of [
    ['# The merge hook. Before git commits', '# The merge hook. Before git makes'],
    ['  # One install at a time:', '    # Only one install at a time:'],
    [`# fstack template ${fingerprint(text)}`, '# fstack template 0123456789ab'],
    ['    tries=$((tries + 1))\n', '\ttries=$((tries + 1))   \n\n'],
  ]) {
    assert.ok(text.includes(from), from);
    assert.equal(fingerprint(text.replace(from, to)), fingerprint(text), from);
  }
  // A comment after code on its line counts as code.
  assert.notEqual(fingerprint('#!/bin/sh\necho a # one\n'), fingerprint('#!/bin/sh\necho a # two\n'));
  assert.equal(withoutComments('#!/bin/sh\n# a\n  # b\necho a # c\n'), '#!/bin/sh\necho a # c\n');
  assert.equal(withoutFormatting('#!/bin/sh\n\n  if true; then\n\t\techo a  b \n  fi\n'), '#!/bin/sh\nif true; then\necho a  b\nfi');
});

/**
 * Templates that a project keeps as they are, with a change to their code and
 * a change to a comment: a JS module and the shell script of the merge hook.
 */
const KEPT = {
  'heavy-lock.mjs': {
    code: ['const twoHours = 2 * 60 * 60;', 'const twoHours = 60;'],
    comment: ['One heavy job at a time on this machine.', 'One heavy job at a time on this computer.'],
  },
  'verify/merge-hook.sh': {
    code: ['wait=${MERGE_HOOK_LOCK_WAIT:-10}', 'wait=${MERGE_HOOK_LOCK_WAIT:-30}'],
    comment: ['# The merge hook. Before git commits', '# The merge hook. Before git makes'],
  },
};

for (const [file, { code, comment }] of Object.entries(KEPT)) {
  test(`an older and an edited ${file} are old, and the audit tells which`, () => {
    const dir = fullRepo();
    const path = join(dir, 'scripts', file);
    const template = readFileSync(path, 'utf8');
    const version = fingerprint(template);
    assert.equal(fingerprintIn(template), version);
    assert.ok(template.includes(code[0]) && template.includes(comment[0]), file);
    const state = () => affectedCheck(audit(dir, env()), `file-${file}`);
    assert.equal(state().state, 'ok');

    // An edited copy: the template's line, with other code.
    writeFileSync(path, template.replace(code[0], code[1]));
    assert.equal(state().state, 'old');
    assert.equal(state().detail, `scripts/${file} is an edited copy: it names template ${version}, the current one, and its code differs from the template's.`);

    // A copy of an earlier template, with that template's line and its code.
    writeFileSync(path, template.replace(code[0], code[1]).replace(`fstack template ${version}`, 'fstack template 0123456789ab'));
    assert.equal(state().state, 'old');
    assert.equal(state().detail, `scripts/${file} is an older copy: it follows template 0123456789ab, and the template is ${version}.`);

    // A copy from before the template had the line.
    writeFileSync(path, template.replace(code[0], code[1]).replace(/^.*fstack template.*\n/m, ''));
    assert.equal(state().state, 'old');
    assert.equal(state().detail, `scripts/${file} is an older copy: it has no fstack template line, and the template is ${version}.`);
    assert.match(format(audit(dir, env())), /Parts with gaps: affected-tests/);

    // The template's code, with other comments.
    writeFileSync(path, template.replace(comment[0], comment[1]));
    assert.equal(state().state, 'old');
    assert.equal(state().detail, `scripts/${file} has the code of template ${version}, and only its comments differ. Take the template's copy: it changes no code, and later audits can name its version.`);
  });
}

test('a copy of merge-hook.sh with another shebang, or none, reads as a shell script', () => {
  const dir = fullRepo();
  const file = 'verify/merge-hook.sh';
  const path = join(dir, 'scripts', file);
  const template = readFileSync(path, 'utf8');
  const version = fingerprint(template);
  const state = () => affectedCheck(audit(dir, env()), `file-${file}`);
  for (const first of ['#!/usr/bin/busybox sh\n', '']) {
    const copy = template.replace('#!/bin/sh\n', first);
    assert.equal(isShell(copy), false, 'the copy alone reads as JavaScript');
    // The template's line: the shebang is code, so the copy is an edited one.
    writeFileSync(path, copy);
    assert.equal(state().detail, `scripts/${file} is an edited copy: it names template ${version}, the current one, and its code differs from the template's.`, JSON.stringify(first));
    // Another line, or none.
    writeFileSync(path, copy.replace(`# fstack template ${version}`, '# fstack template 0123456789ab'));
    assert.equal(state().detail, `scripts/${file} is an older copy: it follows template 0123456789ab, and the template is ${version}.`, JSON.stringify(first));
    writeFileSync(path, copy.replace(/^.*fstack template.*\n/m, ''));
    assert.equal(state().detail, `scripts/${file} is an older copy: it has no fstack template line, and the template is ${version}.`, JSON.stringify(first));
  }
  // The template's code, reindented: the shell reading keeps the line breaks.
  writeFileSync(path, template.replace('    tries=$((tries + 1))\n', '\ttries=$((tries + 1))\n'));
  assert.equal(state().state, 'ok');
  assert.match(state().detail, /is the template, formatted/);
});

/** A copy of the record.test.mjs template edited for a single-package repo whose testFiltered passes no filters. */
function singlePackage(text) {
  return text
    .replaceAll('packages/core', 'src/core')
    .replaceAll("'packages'", "'src'")
    .replace("assert.ok(out.includes(`--filter=...[${mergeBase}]`), out);", "assert.match(out, /^ran pnpm vitest run --project core$/m);")
    .replace("assert.ok(out.includes(`\\n  pnpm turbo run test '--filter=...[${mergeBase}]'\\n`), out);", "assert.ok(out.includes('\\n  pnpm vitest run --project core\\n'), out);");
}

test('a record.test.mjs changed only for the layout is not old', () => {
  const dir = fullRepo();
  const file = join(dir, 'scripts/verify/record.test.mjs');
  const template = readFileSync(file, 'utf8');
  const edited = singlePackage(template);
  assert.notEqual(edited, template);
  assert.ok(!edited.includes('--filter'), 'the edit reaches each filter check');
  writeFileSync(file, edited);
  const result = audit(dir, env());
  const check = result.parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'file-verify/record.test.mjs');
  assert.equal(check.state, 'ok');
  assert.match(check.detail, /with the project's edits/);
  assert.match(format(result), /No gaps/);
});

test('an older record.test.mjs is old, also when it is changed for the layout', () => {
  const dir = fullRepo();
  const file = join(dir, 'scripts/verify/record.test.mjs');
  const template = readFileSync(file, 'utf8');
  const state = () => audit(dir, env()).parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'file-verify/record.test.mjs');

  // A copy of an earlier template, with that template's line.
  const relined = singlePackage(template).replace(/fstack template [0-9a-f]{12}/, 'fstack template 0123456789ab');
  const earlier = relined.replace(/\n {2}it\('reads --base=<ref> as --base <ref>'[\s\S]*?\n {2}\}\);\n/, '\n');
  assert.ok(relined.includes('0123456789ab') && earlier.length < relined.length, 'the copy has another line and lacks a test');
  writeFileSync(file, earlier);
  assert.equal(state().state, 'old');
  assert.match(state().detail, /follows template 0123456789ab, and the template is [0-9a-f]{12}\./);

  // A copy from before the template had the line.
  const unlined = template.replace(/^.*fstack template.*\n/m, '');
  const before = unlined.replace("it('records nothing for a failed run'", "it('records nothing for a run that failed'");
  assert.ok(unlined.length < template.length && before !== unlined, 'the copy lacks the line and has older code');
  writeFileSync(file, before);
  assert.equal(state().state, 'old');
  assert.match(state().detail, /has no fstack template line/);
  assert.match(format(audit(dir, env())), /Parts with gaps: affected-tests/);
});

test('a record.test.mjs with the template line but without one of its tests is old', () => {
  const dir = fullRepo();
  const file = join(dir, 'scripts/verify/record.test.mjs');
  const template = readFileSync(file, 'utf8');
  const merged = singlePackage(template).replace(/\n {2}it\('reads --base=<ref> as --base <ref>'[\s\S]*?\n {2}\}\);\n/, '\n');
  assert.equal(fingerprintIn(merged), fingerprintIn(template));
  assert.ok(!merged.includes("'reads --base=<ref> as --base <ref>'"), 'the copy lacks the test');
  writeFileSync(file, merged);
  const check = audit(dir, env()).parts.find((p) => p.name === 'affected-tests').checks.find((c) => c.id === 'file-verify/record.test.mjs');
  assert.equal(check.state, 'old');
  assert.match(check.detail, /lacks its tests 'reads --base=<ref> as --base <ref>'\./);
});

test('the names of a module are its top-level declarations and its own imports', () => {
  const text = [
    "import { join } from 'node:path';",
    "import {\n  a,\n  b as c,\n} from './x.mjs';",
    "import { d } from '../y.mjs';",
    '// export const COMMENTED = 1;',
    'export const A = 1;',
    'export let B;',
    'const C = () => 0;',
    'export async function f() {',
    '  const inner = 1;',
    '}',
    'function g() {}',
  ].join('\n');
  assert.deepEqual(moduleNames(text).sort(), ['A', 'B', 'C', 'a', 'b', 'd', 'f', 'g'].sort());
});

test('a comment before code on its line is code, and the names after it count', () => {
  const text = "/* layout */ export const NO_TESTS = [\n  'docs/',\n];\n\n/** Doc. */\nexport const B = 1;\n";
  assert.match(withoutComments(text), /export const NO_TESTS = \[\n {2}'docs\/',\n\];/);
  assert.doesNotMatch(withoutComments(text), /Doc\./);
  assert.deepEqual(moduleNames(text), ['NO_TESTS', 'B']);
});

test('a top-level name counts after an indent or a comment, and a nested one does not', () => {
  const text = ['  export const X = 1;', '/* c */ function f() {', '  const inner = 1;', '}', 'for (const y of []) {}'].join('\n');
  assert.deepEqual(moduleNames(text), ['X', 'f']);
});

test('each name of an import from an own module counts', () => {
  assert.deepEqual(moduleNames("import d, { a } from './x.mjs';"), ['d', 'a']);
  assert.deepEqual(moduleNames("import {\n  a, // the first\n  // the rest\n  b,\n} from './x.mjs';"), ['a', 'b']);
  assert.deepEqual(moduleNames("import d from '../y.mjs';\nimport e, { f } from 'node:path';"), ['d']);
});

test('strings, template literals and regular expressions hide what looks like a comment or a name', () => {
  const text = ["const S = '/* no comment';", 'const T = `${ { a: 1 }.a } // no comment`;', 'const R = /\\/\\*[^/]*/g;', 'export const U = 2;', "const V = 'const W = 1';"].join('\n');
  assert.deepEqual(moduleNames(text), ['S', 'T', 'R', 'U', 'V']);
  assert.equal(withoutComments(text), text);
});

test('a test title counts also in it.skip, test.todo and describe.only', () => {
  assert.deepEqual(testTitles("it.skip('a', () => {});\ntest.todo(\"b\");\ndescribe.only(`c ${x} d`, () => {});\nfoo.it('e');"), ['a', 'b', 'c ${x} d']);
});

/**
 * The settings of a single package whose Vitest projects run from the root:
 * CONFIG in verify.mjs, the layout in verify/affected.mjs, the sample tests in
 * verify/affected.test.mjs and the end-to-end test in verify/record.test.mjs.
 */
function projectsLayout(dir) {
  edit(dir, 'scripts/verify.mjs', (text) =>
    text
      .replace("    // PROJECT: add the lint step, for example ['pnpm', 'turbo', 'run', 'lint'].\n", "    ['pnpm', 'eslint', '.'],\n")
      .replace("testAll: ['pnpm', 'turbo', 'run', 'test'],", "testAll: ['pnpm', 'vitest', 'run'],")
      .replace(/testFiltered: \(filters\) => \[[^\]]*\],/, "testFiltered: (filters) => ['pnpm', 'vitest', 'run', ...filters.map((name) => `--project=${name}`)],"),
  );
  edit(dir, 'scripts/verify/affected.mjs', (text) =>
    text
      .replace('export const PACKAGE = /^(apps|packages)\\/[^/]+(?=\\/)/;', 'export const PACKAGE = /^src\\/[^/]+(?=\\/)/;')
      .replace("export const TESTS_RUN_FROM = 'package';", "export const TESTS_RUN_FROM = 'root';")
      .replace(/export const PROJECTS = null;\n(?:\/\/.*\n)+/, "export const PROJECTS = [\n  { folder: 'src/client', runs: ['client'] },\n  { folder: 'src/server', runs: ['server'] },\n];\n")
      .replace("  '.claude/',\n", "  '.claude/',\n  'notes/',\n")
      .replace("  // { path: /^apps\\/web\\/public\\/fonts\\//, tests: ['@acme/api'] },\n", "  { path: /^src\\/client\\/public\\//, tests: ['server'] },\n"),
  );
  edit(dir, 'scripts/verify/affected.test.mjs', (text) => text.replaceAll('packages/core', 'src/core'));
  edit(dir, 'scripts/verify/record.test.mjs', singlePackage);
}

test('copies changed only for a single-package layout with test projects show no gap', () => {
  const dir = fullRepo();
  projectsLayout(dir);
  const result = audit(dir, env());
  for (const file of ['verify.mjs', 'verify/affected.mjs', 'verify/affected.test.mjs', 'verify/record.test.mjs']) {
    const check = affectedCheck(result, `file-${file}`);
    assert.equal(check.state, 'ok', check.detail);
    assert.match(check.detail, /with the project's edits/);
  }
  assert.equal(result.parts.find((p) => p.name === 'affected-tests').gaps, 0);
  assert.match(format(result), /No gaps/);

  // A test that the project skips is still the template's test.
  edit(dir, 'scripts/verify/affected.test.mjs', (text) => text.replace("it('refuses a TESTS_RUN_FROM it does not know'", "it.skip('refuses a TESTS_RUN_FROM it does not know'"));
  assert.equal(affectedCheck(audit(dir, env()), 'file-verify/affected.test.mjs').state, 'ok');
});

/** An older copy of each template that a project edits, other than record.test.mjs: one that lacks a name or a test the template has. */
const LACKS = {
  'verify.mjs': {
    change: (text) => text.replace('import { packageOf, PROJECTS, ruleOf, SCRIPTS_DIR, scopeOf }', 'import { packageOf, ruleOf, SCRIPTS_DIR, scopeOf }'),
    detail: /lacks its names 'PROJECTS'\./,
  },
  'verify/affected.mjs': {
    change: (text) => text.replace('export const READS_THE_WHOLE_REPO = [];\n', ''),
    detail: /lacks its names 'READS_THE_WHOLE_REPO'\./,
  },
  'verify/affected.test.mjs': {
    change: (text) => text.replace(/\n {2}it\('refuses a TESTS_RUN_FROM it does not know'[\s\S]*?\n {2}\}\);\n/, '\n'),
    detail: /lacks its tests 'refuses a TESTS_RUN_FROM it does not know'\./,
  },
};

for (const [file, lacks] of Object.entries(LACKS)) {
  test(`an older ${file} is old, also when it is changed for the layout`, () => {
    const dir = fullRepo();
    projectsLayout(dir);
    const path = join(dir, 'scripts', file);
    const layout = readFileSync(path, 'utf8');
    const state = () => affectedCheck(audit(dir, env()), `file-${file}`);

    // The template's line, without a name or a test of the template.
    edit(dir, `scripts/${file}`, lacks.change);
    assert.equal(fingerprintIn(readFileSync(path, 'utf8')), fingerprintIn(layout));
    assert.equal(state().state, 'old');
    assert.match(state().detail, lacks.detail);

    // A copy of an earlier template, with that template's line.
    writeFileSync(path, layout.replace(/fstack template [0-9a-f]{12}/, 'fstack template 0123456789ab'));
    assert.equal(state().state, 'old');
    assert.match(state().detail, /follows template 0123456789ab, and the template is [0-9a-f]{12}\./);

    // A copy from before the template had the line.
    writeFileSync(path, layout.replace(/^.*fstack template.*\n/m, ''));
    assert.equal(state().state, 'old');
    assert.match(state().detail, /has no fstack template line/);
    assert.match(format(audit(dir, env())), /Parts with gaps: affected-tests/);
  });
}

test('OpenSpec 1.x skills send the owner to openspec-migrate', () => {
  const dir = fullRepo();
  write(dir, '.claude/skills/openspec-explore/SKILL.md', '---\ngeneratedBy: "1.14.3"\n---\n');
  const check = audit(dir, env()).parts.find((p) => p.name === 'openspec').checks.find((c) => c.id === 'openspec-skills');
  assert.equal(check.state, 'old');
  assert.match(check.detail, /openspec-migrate/);
});

test('CLAUDE.md in place of AGENTS.md, and CONTEXT.md in place of GLOSSARY.md, differ', () => {
  const dir = repo();
  write(dir, 'CLAUDE.md', '# Project\n');
  write(dir, 'CONTEXT.md', '# Words\n');
  const agent = states(audit(dir, env()), 'agent-files');
  assert.equal(agent['agents-md'], 'missing');
  assert.equal(agent['claude-md'], 'differs');
  assert.equal(agent.glossary, 'differs');
});

test('a glossary that checks.json names counts', () => {
  const dir = fullRepo();
  write(dir, 'openspec/checks.json', JSON.stringify({ glossary: 'docs/words.md', baselines: {} }));
  write(dir, 'docs/words.md', '# Words\n');
  assert.equal(states(audit(dir, env()), 'agent-files').glossary, 'ok');
});

test('a glossary that points to the domain-modeling skill is old', () => {
  const dir = fullRepo();
  assert.equal(states(audit(dir, env()), 'agent-files')['glossary-pointer'], 'ok');
  write(dir, 'GLOSSARY.md', '# Glossary\n\n<!-- Add terms when a change introduces them. The domain-modeling skill helps. -->\n');
  assert.equal(states(audit(dir, env()), 'agent-files')['glossary-pointer'], 'old');
});

test('a glossary that names the domain-modeling skill outside a comment is not old', () => {
  const dir = fullRepo();
  write(dir, 'GLOSSARY.md', '# Glossary\n\n<!-- a note -->\n\n**Skill**:\nLike the domain-modeling skill of a team.\n\n<!-- another note -->\n');
  assert.equal(states(audit(dir, env()), 'agent-files')['glossary-pointer'], 'ok');
});

test('a kept CONTEXT.md has no glossary-pointer line', () => {
  const dir = repo();
  write(dir, 'CONTEXT.md', '# Words\n\n<!-- The domain-modeling skill helps. -->\n');
  assert.equal(states(audit(dir, env()), 'agent-files')['glossary-pointer'], undefined);
});

test('a repo without a glossary has no glossary-pointer line', () => {
  assert.equal(states(audit(repo(), env()), 'agent-files')['glossary-pointer'], undefined);
});

test('git ignores of the practice are read through git', () => {
  const dir = repo();
  write(dir, '.gitignore', 'e2e/\n');
  const ignore = states(audit(dir, env()), 'gitignore');
  assert.equal(ignore['worktrees-ignored'], 'missing');
  assert.equal(ignore['coverage-tracked'], 'missing');
  assert.equal(ignore['env-ignored'], 'missing');
});

test('missing tools and plugins show in the tools part', () => {
  const result = audit(repo(), env({ openspecVersion: '2.0.0', backlogVersion: null, specChecksRoot: null, plugins: '' }));
  const tools = states(result, 'tools');
  assert.equal(tools['openspec-cli'], 'old');
  assert.equal(tools['backlog-cli'], 'missing');
  assert.equal(tools['spec-checks-cli'], 'missing');
  assert.equal(tools['plugin-backlog@fstack'], 'missing');
});

test('a repo without the section "Design loop" has no gap, and the audit says a project opts in', () => {
  const dir = fullRepo();
  const result = audit(dir, env());
  const part = result.parts.find((p) => p.name === 'design-loop');
  assert.deepEqual(part.checks.map((c) => [c.id, c.state]), [['design-loop', 'info']]);
  assert.equal(part.gaps, 0);
});

test('the design-loop template, with the address filled in, has no gap', () => {
  const dir = fullRepo();
  const section = readFileSync(join(NEW_PROJECT_TEMPLATES, 'design-loop.md'), 'utf8').replace('{{OPENPENCIL_MCP}}', 'https://design.example.ts.net/mcp').replace('{{OPENPENCIL_DOCUMENT}}', '0a1b2c3d-0000-4000-8000-0123456789ab');
  assert.doesNotMatch(section, /\{\{/);
  edit(dir, 'AGENTS.md', (text) => text.replace('## Characters in code', `${section}\n## Characters in code`));
  const loop = states(audit(dir, env()), 'design-loop');
  assert.deepEqual(loop, { 'design-loop': 'ok', 'design-skill': 'ok', 'design-server': 'ok', 'design-document': 'ok', 'design-changes': 'ok', 'design-gate': 'ok' });
});

test('a repo that opted in shows each rule its section lacks', () => {
  const dir = fullRepo();
  // The address is still the placeholder, and the skill is named only outside the section.
  edit(dir, 'AGENTS.md', (text) => `${text}\n## Design loop\n\nThe server is at \`{{OPENPENCIL_MCP}}\`. We draw wireframes first.\n\n## Other\n\nLoad fstack:design-loop. See https://design.example.ts.net/mcp.\n`);
  const result = audit(dir, env());
  assert.deepEqual(states(result, 'design-loop'), { 'design-loop': 'ok', 'design-skill': 'missing', 'design-server': 'missing', 'design-document': 'missing', 'design-changes': 'missing', 'design-gate': 'missing' });
  assert.match(format(result), /Parts with gaps: design-loop/);
});

test('the design-loop section ends at the next heading of its level or above', () => {
  assert.equal(designLoopSection('# A\n\n## Other\n\ntext\n'), null);
  assert.equal(designLoopSection('## Design loop\n\none\n\n### Widths\n\ntwo\n\n## Next\n\nthree\n'), '\n\none\n\n### Widths\n\ntwo\n\n');
  assert.equal(designLoopSection('### design loop\nlast\n'), '\nlast\n');
});

test('the server rule wants an address, not the words /mcp or a longer path', () => {
  const server = (line) => {
    const dir = fullRepo();
    edit(dir, 'AGENTS.md', (text) => `${text}\n## Design loop\n\n${line}\n`);
    return states(audit(dir, env()), 'design-loop')['design-server'];
  };
  assert.equal(server('The address ends in `/mcp`.'), 'missing');
  assert.equal(server('The address is `http://host/mcp-server`.'), 'missing');
  assert.equal(server('The address is `https://design.example.ts.net/mcp`.'), 'ok');
});

test('a fenced block neither opts a repo in nor ends the section', () => {
  assert.equal(designLoopSection('# A\n\n```md\n## Design loop\n```\n'), null);
  assert.equal(designLoopSection('## Design loop\n\n```bash\n# a comment\n```\n\nlast\n'), '\n\n\n\nlast\n');
});

test('the document rule wants an id, and the placeholder is none', () => {
  const dir = fullRepo();
  const section = readFileSync(join(NEW_PROJECT_TEMPLATES, 'design-loop.md'), 'utf8').replace('{{OPENPENCIL_MCP}}', 'https://design.example.ts.net/mcp');
  edit(dir, 'AGENTS.md', (text) => `${text}\n${section}`);
  const loop = states(audit(dir, env()), 'design-loop');
  assert.equal(loop['design-document'], 'missing');
  assert.equal(loop['design-server'], 'ok');
});
