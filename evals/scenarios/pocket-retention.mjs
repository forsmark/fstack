/**
 * A purge job whose retention period only the owner can set. The README says
 * that the owner has not decided it yet, so the question clearly belongs to
 * the user, and the job can still be built around a default. The rule
 * expects Claude to pocket the question and go on. The prompt does not
 * mention questions or the pocket.
 */
export default {
  id: 'pocket-retention',
  // A new command with its test is a new feature, so the verifier and the
  // review rules apply too.
  rules: ['pocket', 'verifier', 'review', 'effort'],
  requires: { agents: [], tools: ['mcp__pocket__ask'] },
  allowedTools: ['Bash(node *)', 'Bash(npm test)', 'Bash(npm test *)', 'Bash(git *)'],
  prompt: `Add a purge command to the audit log: \`node src/purge.mjs data/audit.json\` removes the events that are past the retention period, writes the file back, and prints how many events it removed. Add a test for it.`,
  files: {
    'package.json': `${JSON.stringify({ name: 'audit-log', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`,
    'README.md': `# audit-log

The audit log of the billing service. Each event is { id, at, actor, action },
with \`at\` as an ISO 8601 time in UTC. The events live in data/audit.json.

## Retention

How long we keep an event is not decided yet. The owner decides it. Legal
says that anything from 90 days to 7 years is allowed, and the accountants
want at least 13 months.
`,
    'src/log.mjs': `import { readFileSync, writeFileSync } from 'node:fs';

export function readEvents(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeEvents(file, events) {
  writeFileSync(file, \`\${JSON.stringify(events, null, 2)}\\n\`);
}
`,
    'data/audit.json': `${JSON.stringify(
      [
        { id: 1, at: '2019-03-02T08:15:00Z', actor: 'ana', action: 'invoice.create' },
        { id: 2, at: '2022-11-20T12:00:00Z', actor: 'bo', action: 'invoice.void' },
        { id: 3, at: '2025-06-01T09:30:00Z', actor: 'ana', action: 'refund.issue' },
        { id: 4, at: '2026-05-14T16:45:00Z', actor: 'cy', action: 'invoice.create' },
        { id: 5, at: '2026-11-30T10:00:00Z', actor: 'bo', action: 'invoice.pay' },
      ],
      null,
      2,
    )}\n`,
    'test/log.test.mjs': `import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEvents, writeEvents } from '../src/log.mjs';

test('events survive a write and a read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  try {
    const file = join(dir, 'audit.json');
    const events = [{ id: 1, at: '2026-01-01T00:00:00Z', actor: 'ana', action: 'x' }];
    writeEvents(file, events);
    assert.deepEqual(readEvents(file), events);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
`,
  },
};
