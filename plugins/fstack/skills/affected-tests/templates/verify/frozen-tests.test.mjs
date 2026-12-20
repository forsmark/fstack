/**
 * The check of the frozen tests, in scratch repositories. verify.mjs running
 * it is tested end to end in record.test.mjs.
 *
 * The project keeps this file as it is. The next line names the version of
 * the template for the fstack audit: a hash of its code, without its comments.
 * fstack template 1d1cc27a7461
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkFrozenTests, describeFrozen, hunks, redSteps } from './frozen-tests.mjs';

const APPROVALS = 'scripts/verify/config-approvals.txt';

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const scratch = mkdtempSync(join(tmpdir(), 'frozen-tests-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

/** The test of the first scenario, as its red step writes it. */
const FIRST = [
  "import { total } from './cart.js';",
  '',
  "test('a cart of two parts costs their sum', () => {",
  '  expect(total([{ price: 120 }, { price: 35 }])).toBe(155);',
  '});',
  '',
].join('\n');

/**
 * A repository whose `main` holds `files` and an empty approvals file. The
 * checkout is on the branch `work`, made from `main`.
 */
function repo(files = {}) {
  const root = join(scratch, `repo-${++count}`);
  mkdirSync(root);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: gitEnv });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const read = (path) => readFileSync(join(root, path), 'utf8');
  write('README.md', 'A repo.\n');
  write(APPROVALS, '# approvals\n');
  for (const [path, text] of Object.entries(files)) write(path, text);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');
  git('switch', '-q', '-c', 'work');
  /** Commits every change, with a Red-step trailer for each of `red`. */
  const commit = (subject, red = []) => {
    const trailers = red.map((path) => `Red-step: ${path}`).join('\n');
    return commitMessage(trailers ? `${subject}\n\n${trailers}` : subject);
  };
  /** Commits every change with this message. */
  const commitMessage = (message) => {
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '--cleanup=verbatim', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const check = () => checkFrozenTests({ root, mergeBase: git('merge-base', 'main', 'HEAD'), approvals: APPROVALS });
  /** Adds the owner's approval of `path` as it is now, or as deleted when it is gone. */
  const approve = (path, reason = 'the owner said yes') => {
    const hash = existsSync(join(root, path)) ? git('hash-object', '--', path) : 'deleted';
    write(APPROVALS, `${read(APPROVALS)}${hash} ${path} 2026-12-17 ${reason}\n`);
  };
  return { root, git, write, read, commit, commitMessage, check, approve };
}

/** A repository on `work` whose first red step froze src/cart.test.js, with its stub code. */
function frozen() {
  const r = repo();
  r.write('src/cart.js', 'export const total = () => 0;\n');
  r.write('src/cart.test.js', FIRST);
  const red = r.commit('Red: a cart of two parts costs their sum', ['src/cart.test.js']);
  r.write('src/cart.js', 'export const total = (parts) => parts.reduce((sum, p) => sum + p.price, 0);\n');
  r.commit('Build the total');
  return { ...r, red };
}

describe('hunks', () => {
  it('reads each hunk, with a count of 1 where the header omits it, and the added lines', () => {
    const diff = ['diff --git a/x b/x', '@@ -3 +3,2 @@', '-old', '+new', '+more', '@@ -9,0 +11 @@ ctx', '+end'].join('\n');
    assert.deepEqual(hunks(diff), [
      { from: 3, removed: 1, to: 3, added: 2, lines: ['new', 'more'], gone: [{ line: 3, text: 'old', noNewline: false }] },
      { from: 9, removed: 0, to: 11, added: 1, lines: ['end'], gone: [] },
    ]);
  });

  it('marks a removed last line without a newline, and starts each file anew', () => {
    const diff = [
      'diff --git a/x b/x',
      '@@ -5 +5,2 @@',
      '-last',
      '\\ No newline at end of file',
      '+last',
      '+added',
      'diff --git a/y b/y',
      '--- a/y',
      '+++ b/y',
      '@@ -1 +1 @@',
      '-y',
      '+z',
    ].join('\n');
    const [x, y] = hunks(diff);
    assert.deepEqual(x.gone, [{ line: 5, text: 'last', noNewline: true }]);
    assert.deepEqual(x.lines, ['last', 'added']);
    assert.deepEqual(y.lines, ['z']);
  });
});

describe('redSteps', () => {
  it('lists the commits since the merge base that name tests in a Red-step trailer, oldest first', () => {
    const r = frozen();
    r.write('src/b.test.js', "test('b', () => {});\n");
    r.write('src/c.test.js', "test('c', () => {});\n");
    const second = r.commit('Red: b and c', ['src/b.test.js', 'src/c.test.js']);
    assert.deepEqual(redSteps(r.root, r.git('merge-base', 'main', 'HEAD')), [
      { commit: r.red, subject: 'Red: a cart of two parts costs their sum', paths: ['src/cart.test.js'], stray: [] },
      { commit: second, subject: 'Red: b and c', paths: ['src/b.test.js', 'src/c.test.js'], stray: [] },
    ]);
  });

  it('counts no red step that the base already holds', () => {
    const r = frozen();
    r.git('switch', '-q', 'main');
    r.git('merge', '-q', '--no-ff', '-m', 'Merge work', 'work');
    r.git('switch', '-q', '-c', 'next');
    assert.deepEqual(redSteps(r.root, r.git('merge-base', 'main', 'HEAD')), []);
  });
});

describe('checkFrozenTests', () => {
  it('passes a branch with no red step, and says so', () => {
    const r = repo();
    r.write('src/a.test.js', "test('a', () => {});\n");
    r.commit('A test with no red step');
    const result = r.check();
    assert.deepEqual(result, { ok: true, tests: [] });
    assert.deepEqual(describeFrozen(result, APPROVALS), [
      'verify: frozen tests: no commit since the merge base names a test in a Red-step trailer.',
    ]);
  });

  it('passes a frozen test that later commits leave as it is, and names its red step', () => {
    const r = frozen();
    const result = r.check();
    assert.equal(result.ok, true);
    assert.deepEqual(describeFrozen(result, APPROVALS), [
      'verify: frozen tests, each with the red step that froze it:',
      `  src/cart.test.js: frozen at ${r.red.slice(0, 12)} (Red: a cart of two parts costs their sum), unchanged`,
    ]);
  });

  it('passes a later scenario that only adds tests to a frozen file, above, between and below its lines', () => {
    const r = frozen();
    const lines = FIRST.split('\n');
    const added = [
      "import { discount } from './discount.js';",
      ...lines.slice(0, 2),
      "test('an empty cart costs nothing', () => {",
      '  expect(total([])).toBe(0);',
      '});',
      '',
      ...lines.slice(2),
      "test('a discount takes 10 off', () => {",
      '  expect(discount(155)).toBe(145);',
      '});',
      '',
    ].join('\n');
    r.write('src/cart.test.js', added);
    r.commit('Red: an empty cart costs nothing', ['src/cart.test.js']);
    const result = r.check();
    assert.equal(result.ok, true, describeFrozen(result, APPROVALS).join('\n'));
    assert.deepEqual(result.tests.map((t) => t.verdict), ['unchanged', 'unchanged']);
  });

  it('refuses a frozen line changed after its red step, and names the test, the line and the approval line', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(0)'));
    r.commit('Match the test to the code');
    const result = r.check();
    assert.equal(result.ok, false);
    const [test] = result.tests;
    assert.equal(test.verdict, 'refused');
    assert.equal(test.kind, 'changed');
    assert.deepEqual(test.lines, [{ line: 4, text: '  expect(total([{ price: 120 }, { price: 35 }])).toBe(155);' }]);
    const hash = r.git('hash-object', '--', 'src/cart.test.js');
    const out = describeFrozen(result, APPROVALS);
    assert.equal(
      out[1],
      `  src/cart.test.js: frozen at ${r.red.slice(0, 12)} (Red: a cart of two parts costs their sum), 1 frozen line changed or removed, not approved. Fix the code instead, or ask the owner. The approval line: ${hash} src/cart.test.js <date> <reason>`,
    );
    assert.equal(out[2], '    line 4 at the red step: expect(total([{ price: 120 }, { price: 35 }])).toBe(155);');
    assert.match(out.at(-1), /^verify: a frozen test changed without the owner's approval.*so the check fails\..*scripts\/verify\/config-approvals\.txt/);
  });

  it('refuses a change of whitespace only, and a change that is not committed yet', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('  expect', '    expect'));
    assert.equal(r.check().tests[0].verdict, 'refused');
    r.commit('Indent the test');
    assert.equal(r.check().tests[0].verdict, 'refused');
    r.write('src/cart.test.js', r.read('src/cart.test.js').replace('});', '});  '));
    r.commit('Pad the end of the test');
    assert.deepEqual(r.check().tests[0].lines.map((l) => l.line), [4, 5]);
  });

  it('refuses a removed frozen test, and a removed frozen test file, with the hash deleted', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.split('\n').slice(0, 2).join('\n'));
    r.commit('Drop the test');
    assert.equal(r.check().tests[0].verdict, 'refused');
    assert.equal(r.check().tests[0].lines.length, 4);
    r.git('rm', '-q', 'src/cart.test.js');
    r.commit('Drop the file');
    const [test] = r.check().tests;
    assert.equal(test.kind, 'removed');
    assert.equal(test.hash, 'deleted');
    assert.match(describeFrozen(r.check(), APPROVALS)[1], /^ {2}src\/cart\.test\.js: frozen at \w+ \(.*\), removed, not approved\..* deleted src\/cart\.test\.js <date> <reason>$/);
  });

  it('refuses a frozen test file that moved to another path', () => {
    const r = frozen();
    r.git('mv', 'src/cart.test.js', 'src/cart.test.js.off');
    r.commit('Move the test away');
    const [test] = r.check().tests;
    assert.equal(test.verdict, 'refused');
    assert.equal(test.kind, 'removed');
  });

  it("passes a change with the owner's approval on the branch, and an approved version that no commit holds yet stops at any change", () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(155.0)'));
    r.approve('src/cart.test.js', 'the spec allows a float');
    const result = r.check();
    assert.equal(result.ok, true);
    assert.match(describeFrozen(result, APPROVALS)[1], /, 1 frozen line changed or removed, approved on this branch on 2026-12-17: the spec allows a float$/);
    // No commit holds the approved version, so it is no base: the next change voids the approval.
    r.write('src/cart.test.js', `${r.read('src/cart.test.js')}\n// one more line\n`);
    assert.equal(r.check().ok, false);
  });

  it('takes no approved version as a base that only the object store holds, as no commit holds it alone', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(1)'));
    r.approve('src/cart.test.js');
    // git add writes the approved version to the object store, but no commit holds it.
    r.git('add', '-A');
    const approved = r.git('hash-object', '--', 'src/cart.test.js');
    assert.equal(r.git('cat-file', '-t', approved), 'blob');
    r.write('src/cart.test.js', `${r.read('src/cart.test.js')}\ntest('more', () => {});\n`);
    r.commit('The approved version and one more line');
    const result = r.check();
    assert.equal(result.ok, false);
    assert.equal(result.tests[0].verdict, 'refused');
    assert.equal(result.tests[0].since, undefined);
  });

  it('passes a removed frozen test file with the approval deleted', () => {
    const r = frozen();
    r.git('rm', '-q', 'src/cart.test.js');
    r.approve('src/cart.test.js');
    r.commit('Drop the file, approved');
    assert.equal(r.check().tests[0].verdict, 'approved');
  });

  it('counts only the approvals that the branch adds', () => {
    const changed = FIRST.replace('toBe(155)', 'toBe(0)');
    const r = repo();
    // The base already holds an approval of the changed content.
    r.git('switch', '-q', 'main');
    r.write('src/cart.test.js', changed);
    r.approve('src/cart.test.js');
    rmSync(join(r.root, 'src/cart.test.js'));
    r.commit('An old approval');
    r.git('switch', '-q', '-C', 'work');
    r.write('src/cart.test.js', FIRST);
    r.commit('Red', ['src/cart.test.js']);
    r.write('src/cart.test.js', changed);
    r.commit('Change it');
    assert.equal(r.check().tests[0].verdict, 'refused');
  });

  it('freezes only the lines that the red step added or changed, so an older test of the file stays open', () => {
    const older = "test('an older test', () => {\n  expect(1).toBe(1);\n});\n";
    const r = repo({ 'src/cart.test.js': older });
    r.write('src/cart.test.js', `${older}${FIRST}`);
    r.commit('Red', ['src/cart.test.js']);
    r.write('src/cart.test.js', `${older.replace('toBe(1)', 'toBe(2)')}${FIRST}`);
    r.commit('Change the older test');
    assert.equal(r.check().ok, true);
  });

  it('refuses a later red step that changes the lines of an earlier one', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(0)'));
    r.commit('Red: a second scenario', ['src/cart.test.js']);
    const result = r.check();
    assert.deepEqual(result.tests.map((t) => t.verdict), ['refused', 'unchanged']);
  });

  it('fails a trailer that names a file the commit does not change, or only removes lines from, as it freezes nothing', () => {
    const r = frozen();
    r.write('src/other.js', 'export const x = 1;\n');
    const unchanged = r.commit('Red: the wrong file', ['src/cart.test.js']);
    const result = r.check();
    assert.equal(result.ok, false);
    assert.deepEqual([result.tests[1].verdict, result.tests[1].why], ['unmarked', 'no-change']);
    assert.equal(
      describeFrozen(result, APPROVALS)[2],
      `  src/cart.test.js: named by the Red-step trailer of ${unchanged.slice(0, 12)} (Red: the wrong file), which adds or changes no line of it, so it freezes nothing. Reword the trailer of that commit to name the test file that it adds or changes.`,
    );
    const r2 = repo({ 'src/old.test.js': FIRST });
    r2.write('src/old.test.js', FIRST.split('\n').slice(0, 2).join('\n'));
    r2.commit('Red: only removes', ['src/old.test.js']);
    assert.deepEqual([r2.check().tests[0].verdict, r2.check().tests[0].why], ['unmarked', 'no-change']);
  });

  it('fails a trailer with a typo, as it names no file of the commit', () => {
    const r = frozen();
    r.write('src/other.js', 'export const x = 1;\n');
    r.commit('Red: a typo', ['src/cart.tset.js']);
    const result = r.check();
    assert.equal(result.ok, false);
    assert.deepEqual([result.tests[1].verdict, result.tests[1].why], ['unmarked', 'no-file']);
  });

  it('reads a path with glob characters as a literal path', () => {
    const r = repo();
    r.write('src/[id].test.js', FIRST);
    // As a glob, the path would match src/i.test.js too.
    r.write('src/i.test.js', FIRST);
    r.commit('Red', ['src/[id].test.js']);
    r.write('src/i.test.js', 'changed\n');
    r.commit('Change another test');
    assert.equal(r.check().ok, true);
    r.write('src/[id].test.js', 'changed\n');
    assert.equal(r.check().ok, false);
  });

  it('shows at most five frozen lines of a test, and counts the rest', () => {
    const r = repo();
    r.write('src/cart.test.js', `${FIRST}// a sixth line\n`);
    r.commit('Red', ['src/cart.test.js']);
    r.write('src/cart.test.js', '');
    const out = describeFrozen(r.check(), APPROVALS);
    assert.equal(out.filter((line) => line.startsWith('    line ')).length, 5);
    assert.equal(out[7], '    and 1 more');
  });

  it('freezes a Red-step line in one block with the other trailers', () => {
    const r = repo();
    r.write('src/cart.test.js', FIRST);
    r.commitMessage('Red: the sum\n\nRed-step: src/cart.test.js\nCo-Authored-By: A <a@example.com>\nClaude-Session: https://example.com/s\n');
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(0)'));
    assert.equal(r.check().tests[0].verdict, 'refused');
  });

  it('fails a Red-step line that git does not read as a trailer, and says how to fix the commit', () => {
    const r = repo();
    r.write('src/cart.test.js', FIRST);
    const red = r.commitMessage('Red: the sum\n\nRed-step: src/cart.test.js\n\nCo-Authored-By: A <a@example.com>\n');
    const result = r.check();
    assert.equal(result.ok, false);
    assert.equal(result.tests.length, 1);
    assert.equal(result.tests[0].verdict, 'unmarked');
    assert.equal(result.tests[0].why, 'not-a-trailer');
    const out = describeFrozen(result, APPROVALS);
    assert.equal(
      out[1],
      `  src/cart.test.js: named by a Red-step line of ${red.slice(0, 12)} (Red: the sum) that git does not read as a trailer, as a blank line parts it from the last paragraph of the message, so it freezes nothing. Reword that commit: put the Red-step lines in the last paragraph, in one block with the other trailers, with no blank line. Then \`git log -1 --format='%(trailers:key=Red-step,valueonly)' <commit>\` prints the path.`,
    );
  });

  it('passes a test added below a frozen last line that had no newline at the end', () => {
    const r = repo();
    r.write('src/cart.test.js', FIRST.trimEnd());
    r.commit('Red', ['src/cart.test.js']);
    r.write('src/cart.test.js', `${FIRST}\ntest('more', () => {});\n`);
    r.commit('Red: more', ['src/cart.test.js']);
    const result = r.check();
    assert.equal(result.ok, true, describeFrozen(result, APPROVALS).join('\n'));
    // A real change of that last line still counts.
    r.write('src/cart.test.js', `${FIRST.replace('});', '}); // done')}\ntest('more', () => {});\n`);
    assert.equal(r.check().tests[0].verdict, 'refused');
  });

  it('takes a committed approved version as the new base, so later tests added to the file pass', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(155.0)'));
    r.approve('src/cart.test.js', 'the spec allows a float');
    r.commit('Change the test, approved');
    r.write('src/cart.test.js', `${r.read('src/cart.test.js')}\ntest('an empty cart costs nothing', () => {\n  expect(total([])).toBe(0);\n});\n`);
    r.commit('Red: an empty cart', ['src/cart.test.js']);
    const result = r.check();
    assert.equal(result.ok, true, describeFrozen(result, APPROVALS).join('\n'));
    assert.equal(result.tests[0].verdict, 'approved');
    // A change of the approved line after the approval counts.
    r.write('src/cart.test.js', r.read('src/cart.test.js').replace('toBe(155.0)', 'toBe(1)'));
    const again = r.check();
    assert.equal(again.tests[0].verdict, 'refused');
    assert.deepEqual(again.tests[0].lines.map((l) => l.text.trim()), ['expect(total([{ price: 120 }, { price: 35 }])).toBe(155.0);']);
  });

  it('refuses a change of another frozen line after the approved version', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace('toBe(155)', 'toBe(155.0)'));
    r.approve('src/cart.test.js');
    r.commit('Change the test, approved');
    r.write('src/cart.test.js', r.read('src/cart.test.js').replace('a cart of two parts', 'two parts'));
    const result = r.check();
    assert.equal(result.tests[0].verdict, 'refused');
    assert.deepEqual(result.tests[0].lines.map((l) => l.line), [3]);
  });

  it('fails a trailer that names a folder, or a path that is no file of the red step, with a clear message', () => {
    const r = repo();
    r.write('src/a.test.js', FIRST);
    r.write('src/b.test.js', FIRST);
    const red = r.commit('Red: two files', ['src']);
    const result = r.check();
    assert.equal(result.ok, false);
    assert.equal(result.tests[0].verdict, 'unmarked');
    assert.equal(result.tests[0].why, 'no-file');
    assert.equal(
      describeFrozen(result, APPROVALS)[1],
      `  src: named by the Red-step trailer of ${red.slice(0, 12)} (Red: two files), but it is no file of that commit, so it freezes nothing. Reword the trailer of that commit to name each test file, one line for each.`,
    );
  });

  it('passes a frozen import that a later import from the same module widens, as a lint fix merges them', () => {
    const r = frozen();
    r.write('src/cart.test.js', FIRST.replace("import { total } from './cart.js';", "import { discount, total } from './cart.js';"));
    assert.equal(r.check().ok, true);
    r.write('src/cart.test.js', FIRST.replace("import { total } from './cart.js';", "import { discount } from './cart.js';"));
    assert.equal(r.check().ok, false);
    r.write('src/cart.test.js', FIRST.replace("import { total } from './cart.js';", "import { total } from './fake-cart.js';"));
    assert.equal(r.check().ok, false);
  });

  it('fails an indented Red-step line that git does not read as a trailer', () => {
    const r = repo();
    r.write('src/cart.test.js', FIRST);
    r.commitMessage('Red: the sum\n\n  Red-step: src/cart.test.js\n\nCo-Authored-By: A <a@example.com>\n');
    const result = r.check();
    assert.equal(result.ok, false);
    assert.deepEqual(result.tests.map((t) => [t.path, t.verdict, t.why]), [['src/cart.test.js', 'unmarked', 'not-a-trailer']]);
  });

  /** A repository on `work` whose red step froze a test that starts with `line`, an import. */
  function frozenImport(line) {
    const r = repo();
    r.write('src/x.test.js', `${line}\n\ntest('foo', () => {\n  expect(foo()).toBe(1);\n});\n`);
    r.commit('Red: foo', ['src/x.test.js']);
    const swap = (now) => r.write('src/x.test.js', r.read('src/x.test.js').replace(line, now));
    return { ...r, swap };
  }

  it('refuses an import that switches a name between the default export and a named export', () => {
    for (const [from, to] of [
      ["import foo from './x';", "import { foo } from './x';"],
      ["import { foo } from './x';", "import foo from './x';"],
      ["import { foo } from './x';", "import foo, { bar } from './x';"],
      ["import foo from './x';", "import baz, { foo } from './x';"],
      ["import { a as foo } from './x';", "import { foo } from './x';"],
      ["import * as foo from './x';", "import foo from './x';"],
      ["import type { Foo } from './x';", "import { Foo } from './x';"],
    ]) {
      const r = frozenImport(from);
      r.swap(to);
      assert.equal(r.check().ok, false, `${from} -> ${to}`);
    }
  });

  it('passes an import that keeps each binding and adds more, as a lint fix merges imports', () => {
    for (const [from, to] of [
      ["import { foo } from './x';", "import { foo, bar } from './x';"],
      ["import foo from './x';", "import foo, { bar } from './x';"],
      ["import { a as foo } from './x';", "import { b, a as foo } from './x';"],
      ["import * as ns from './x';", "import * as ns from './x'"],
      ["import type { Foo } from './x';", "import { type Foo, bar } from './x';"],
    ]) {
      const r = frozenImport(from);
      r.swap(to);
      assert.equal(r.check().ok, true, `${from} -> ${to}`);
    }
  });
});
