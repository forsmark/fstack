import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { run, VENDOR_DIR } from '../lib/checks/vendor.mjs';
import { tempFolder, writeChecks } from './temp-repo.mjs';

const { version } = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8'));

let root;
beforeEach(() => {
  root = tempFolder();
  writeChecks(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// The rule of the new-project AGENTS.md template: an invisible or look-alike
// character in code is a braced escape, as '\u{2028}', and a regex that holds
// one has the u flag. A four-digit or \x escape, and the raw character, break it.
const SHORT_ESCAPE = /\\(?:u[0-9A-Fa-f]{4}|x[0-9A-Fa-f]{2})/u;
const INVISIBLE =
  /[\u{0}-\u{8}\u{B}\u{C}\u{E}-\u{1F}\u{7F}-\u{A0}\u{AD}\u{34F}\u{61C}\u{115F}\u{1160}\u{180E}\u{2000}-\u{200F}\u{2028}-\u{202F}\u{205F}-\u{206F}\u{3000}\u{3164}\u{FE00}-\u{FE0F}\u{FEFF}\u{FFF9}-\u{FFFB}]/u;
const LOOK_ALIKE = /[\u{370}-\u{4FF}\u{2010}-\u{2015}\u{2018}-\u{201F}\u{2032}\u{2033}\u{2212}\u{FF01}-\u{FF5E}]/u;

/** Each line under `folder` that breaks the rule, as `<file>:<line>`. */
function ruleBreaks(folder) {
  const breaks = [];
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    readFileSync(path, 'utf8')
      .split('\n')
      .forEach((line, at) => {
        if ([SHORT_ESCAPE, INVISIBLE, LOOK_ALIKE].some((rule) => rule.test(line))) {
          breaks.push(`${relative(folder, path)}:${at + 1}`);
        }
      });
  }
  return breaks;
}

describe('vendor', () => {
  it('copies bin/ and lib/ and writes VERSION into the project', () => {
    const result = run({ root });
    assert.deepEqual(result, { problems: [], summary: `copied version ${version} to ${VENDOR_DIR}` });
    const target = join(root, VENDOR_DIR);
    assert.ok(existsSync(join(target, 'bin', 'spec-checks')));
    assert.ok(existsSync(join(target, 'lib', 'cli.mjs')));
    assert.ok(existsSync(join(target, 'lib', 'checks', 'gate.mjs')));
    assert.equal(readFileSync(join(target, 'VERSION'), 'utf8'), `${version}\n`);
    assert.match(readFileSync(join(target, 'README.md'), 'utf8'), /Do not edit it here/);
  });

  it('names the version it replaces, and removes the files of the old copy', () => {
    run({ root });
    writeFileSync(join(root, VENDOR_DIR, 'VERSION'), '0.0.1\n');
    writeFileSync(join(root, VENDOR_DIR, 'lib', 'stale.mjs'), '');
    assert.equal(run({ root }).summary, `copied version ${version} to ${VENDOR_DIR}, replacing 0.0.1`);
    assert.ok(!existsSync(join(root, VENDOR_DIR, 'lib', 'stale.mjs')));
  });

  it('makes a copy that runs, and that refuses to vendor itself', () => {
    run({ root });
    const bin = join(root, VENDOR_DIR, 'bin', 'spec-checks');
    assert.equal(spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' }).status, 0);
    const itself = spawnSync(process.execPath, [bin, 'vendor', '--root', root], { encoding: 'utf8' });
    assert.equal(itself.status, 1);
    assert.match(itself.stderr, /vendor: this is the vendored copy\. Run vendor from the plugin/);
  });

  it('copies no file that writes an invisible or look-alike character other than as a braced escape', () => {
    run({ root });
    assert.deepEqual(ruleBreaks(join(root, VENDOR_DIR)), []);
  });

  it('finds a four-digit escape, a raw invisible character and a raw look-alike', () => {
    const folder = join(root, 'samples');
    mkdirSync(folder);
    const backslash = String.fromCodePoint(92);
    writeFileSync(join(folder, 'escape.mjs'), `const a = '${backslash}u2028';\nconst b = /${backslash}x00/;\n`);
    writeFileSync(join(folder, 'raw.mjs'), `const ok = '${backslash}u{2028}';\nconst c = '${String.fromCodePoint(0x200b)}';\n`);
    writeFileSync(join(folder, 'dash.mjs'), `const d = /${String.fromCodePoint(0x2013)}/;\n`);
    assert.deepEqual(ruleBreaks(folder).sort(), ['dash.mjs:1', 'escape.mjs:1', 'escape.mjs:2', 'raw.mjs:2']);
  });
});
