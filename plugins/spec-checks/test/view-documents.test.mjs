import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  bodyLines,
  changeNames,
  changeSummary,
  DOCUMENT_LIMIT,
  findViewRoot,
  listDocuments,
  readChange,
  readInside,
  titleOf,
} from '../lib/view/documents.mjs';
import { renderChange, renderDocument, renderIndex } from '../lib/view/render.mjs';
import { readView } from '../lib/view/model.mjs';
import { tempFolder, tempRepo } from './temp-repo.mjs';

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const CHANGE = 'openspec/changes/add-tracker';

const PROPOSAL = `# Proposal: add tracker

## Why

Parcels arrive through four couriers,
and each has its own app.

Second paragraph.

## What Changes

- Add a list
`;

describe('listDocuments', () => {
  it('lists tracked and new Markdown files in a git repo, and leaves out what .gitignore hides', () => {
    const repo = tempRepo();
    try {
      write(repo.root, {
        '.gitignore': 'secret/\n',
        'README.md': '# Readme\n',
        'docs/plan.md': '# Plan\n',
        'secret/notes.md': 'hidden\n',
        'openspec/specs/a/spec.md': '# A\n',
        [`${CHANGE}/proposal.md`]: PROPOSAL,
        '.claude/skills/x/SKILL.md': 'tool file\n',
        'tools/spec-checks/README.md': 'vendored\n',
        'src/code.ts': 'not markdown\n',
      });
      repo.git('add', 'README.md', '.gitignore');
      repo.git('commit', '-q', '-m', 'start');
      assert.deepEqual(listDocuments(repo.root), { paths: ['README.md', 'docs/plan.md'], truncated: false });
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  });

  it('walks a folder that is no git repo, and skips node_modules and dot folders', () => {
    const root = tempFolder();
    try {
      write(root, { 'a.md': 'a', 'node_modules/p/README.md': 'p', '.cache/x.md': 'x', 'b/c.md': 'c' });
      assert.deepEqual(listDocuments(root).paths, ['a.md', 'b/c.md']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('leaves out a link, tracked or new, and never reads through one', () => {
    const repo = tempRepo();
    const outside = tempFolder();
    try {
      writeFileSync(join(outside, 'secret.md'), 'outside');
      write(repo.root, { 'docs/plan.md': '# Plan\n' });
      symlinkSync(join(outside, 'secret.md'), join(repo.root, 'tracked.md'));
      symlinkSync(join(outside, 'secret.md'), join(repo.root, 'docs/new.md'));
      symlinkSync(outside, join(repo.root, 'linked'));
      repo.git('add', 'tracked.md');
      repo.git('commit', '-q', '-m', 'link');
      assert.deepEqual(listDocuments(repo.root).paths, ['docs/plan.md']);
      assert.equal(readInside(repo.root, 'tracked.md'), null);
      assert.equal(readInside(repo.root, 'linked/secret.md'), null);
      assert.equal(readInside(repo.root, 'docs/plan.md'), '# Plan\n');
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('counts only listed files toward the limit when it walks a folder', () => {
    const root = tempFolder();
    try {
      for (let at = 0; at <= DOCUMENT_LIMIT + 1; at += 1) write(root, { [`openspec/specs/c${at}/spec.md`]: 'x' });
      write(root, { 'src/notes.md': 'n' });
      assert.deepEqual(listDocuments(root), { paths: ['src/notes.md'], truncated: false });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('stops at the limit, and says that it did', () => {
    const root = tempFolder();
    try {
      for (let at = 0; at <= DOCUMENT_LIMIT + 1; at += 1) write(root, { [`docs/${String(at).padStart(4, '0')}.md`]: 'x' });
      const { paths, truncated } = listDocuments(root);
      assert.equal(paths.length, DOCUMENT_LIMIT);
      assert.equal(truncated, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('readChange', () => {
  it('reads the proposal, the design, the tasks, each delta spec, then the other files, and leaves out the archive', () => {
    const root = tempFolder();
    try {
      write(root, {
        [`${CHANGE}/tasks.md`]: '# Tasks\n- [ ] one\n',
        [`${CHANGE}/proposal.md`]: PROPOSAL,
        [`${CHANGE}/design.md`]: '# Design\n',
        [`${CHANGE}/specs/zeta/spec.md`]: '## ADDED Requirements\n',
        [`${CHANGE}/specs/alpha/spec.md`]: '## ADDED Requirements\n',
        [`${CHANGE}/notes/risk.md`]: '# Risk\n',
        'openspec/changes/archive/2026-01-01-old/proposal.md': '# Old\n',
      });
      assert.deepEqual(changeNames(root), ['add-tracker']);
      const change = readChange(root, 'add-tracker');
      assert.deepEqual(
        change.parts.map((part) => [part.label, part.path]),
        [
          ['Proposal', `${CHANGE}/proposal.md`],
          ['Design', `${CHANGE}/design.md`],
          ['Tasks', `${CHANGE}/tasks.md`],
          ['Spec delta: alpha', `${CHANGE}/specs/alpha/spec.md`],
          ['Spec delta: zeta', `${CHANGE}/specs/zeta/spec.md`],
          ['notes/risk.md', `${CHANGE}/notes/risk.md`],
        ],
      );
      const outside = tempFolder();
      writeFileSync(join(outside, 'leak.md'), 'outside');
      symlinkSync(join(outside, 'leak.md'), join(root, CHANGE, 'notes/leak.md'));
      symlinkSync(join(outside, 'gone.md'), join(root, CHANGE, 'dangling.md'));
      symlinkSync(join(outside, 'gone'), join(root, 'openspec/changes/dangling-change'));
      assert.deepEqual(changeNames(root), ['add-tracker'], 'a link in openspec/changes is no change');
      assert.deepEqual(
        readChange(root, 'add-tracker').parts.map((part) => part.label),
        ['Proposal', 'Design', 'Tasks', 'Spec delta: alpha', 'Spec delta: zeta', 'notes/risk.md'],
        'a link in a change is left out',
      );
      rmSync(outside, { recursive: true, force: true });
      assert.equal(readChange(root, 'archive'), null);
      assert.equal(readChange(root, '../specs'), null);
      assert.equal(changeSummary(root, 'add-tracker'), 'Parcels arrive through four couriers, and each has its own app.');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('titleOf and bodyLines', () => {
  it('take the first heading as the title, and leave it out of the body', () => {
    assert.equal(titleOf('\n# Plan: one\n\ntext'), 'Plan: one');
    assert.equal(titleOf('text first\n# Late'), null);
    assert.deepEqual(bodyLines('# Plan\n\ntext'), ['', 'text']);
    assert.deepEqual(bodyLines('## Why\ntext'), ['## Why', 'text']);
    assert.equal(titleOf('<!-- lint: off -->\n# Project\ntext'), 'Project');
    assert.deepEqual(bodyLines('<!-- lint: off -->\n# Project\ntext'), ['<!-- lint: off -->', 'text']);
    assert.equal(titleOf('# Notes on C#'), 'Notes on C#');
    assert.equal(titleOf('# Closed ##'), 'Closed');
  });
});

describe('findViewRoot', () => {
  it('takes the nearest folder with openspec/, else the top of the git repo, else null', () => {
    const repo = tempRepo();
    const plain = tempFolder();
    try {
      write(repo.root, { 'docs/a.md': 'a' });
      assert.equal(findViewRoot(join(repo.root, 'docs')), repo.root);
      write(repo.root, { 'app/openspec/config.yaml': 'schema: spec-driven\n' });
      assert.equal(findViewRoot(join(repo.root, 'app')), join(repo.root, 'app'));
      assert.equal(findViewRoot(plain), null);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
      rmSync(plain, { recursive: true, force: true });
    }
  });
});

describe('the change and document pages', () => {
  it('show each part under its own heading, escape the text, and link the parts from the index', () => {
    const root = tempFolder();
    try {
      write(root, {
        [`${CHANGE}/proposal.md`]: PROPOSAL.replace('Second paragraph.', 'A <script>alert(1)</script> tag.'),
        [`${CHANGE}/specs/sign-in/spec.md`]: '## ADDED Requirements\n### Requirement: Link\nThe system SHALL mail a link.\n',
        'docs/plan.md': '# The plan\n\nStep one.\n',
      });
      const view = readView(root);
      const change = renderChange(view, readChange(root, 'add-tracker'));
      assert.match(change, /<h1>add-tracker<\/h1>/);
      assert.match(change, /id="proposal"/);
      assert.match(change, /id="spec-delta-sign-in"/);
      assert.match(change, /&lt;script&gt;/);
      assert.doesNotMatch(change, /<script>alert/);
      assert.doesNotMatch(change, /Proposal: add tracker/, 'the file title is not shown twice');
      const doc = renderDocument(view, 'docs/plan.md', '# The plan\n\nStep one.\n');
      assert.match(doc, /<h1>The plan<\/h1>/);
      assert.match(doc, /Step one\./);
      const index = renderIndex(view);
      assert.match(index, /href="\/change\/add-tracker"/);
      assert.match(index, /Parcels arrive through four couriers/);
      assert.match(index, /href="\/doc\/docs\/plan\.md"/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
