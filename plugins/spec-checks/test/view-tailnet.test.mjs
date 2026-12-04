import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { servedTarget, startTailnet, tailnetName } from '../lib/view/tailnet.mjs';

const NAME = 'devbox.example.ts.net';

/** A fake tailscale CLI: answers from `replies`, keyed by the joined arguments, and records each call. */
function fake(replies) {
  const calls = [];
  const run = (args) => {
    const key = args.join(' ');
    calls.push(key);
    return replies[key] ?? { ok: true, out: '', err: '' };
  };
  return { run, calls };
}

const running = { ok: true, out: JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${NAME}.` } }), err: '' };
const served = (port, proxy) => ({
  ok: true,
  out: JSON.stringify({ TCP: { [port]: { HTTPS: true } }, Web: { [`${NAME}:${port}`]: { Handlers: { '/': { Proxy: proxy } } } } }),
  err: '',
});

describe('tailnetName', () => {
  it('reads the DNS name without its last dot', () => {
    assert.equal(tailnetName(fake({ 'status --json': running }).run), NAME);
  });

  it('says why when tailscale is missing, stopped or has no name', () => {
    assert.throws(() => tailnetName(fake({ 'status --json': { ok: false, out: '', err: 'tailscale is not installed' } }).run), /not installed/);
    assert.throws(() => tailnetName(fake({ 'status --json': { ok: true, out: '{"BackendState":"Stopped"}', err: '' } }).run), /not connected/);
    assert.throws(() => tailnetName(fake({ 'status --json': { ok: true, out: '{"BackendState":"Running","Self":{}}', err: '' } }).run), /no DNS name/);
  });
});

describe('startTailnet', () => {
  it('adds the entry for a free port, and removes it once on stop', () => {
    const { run, calls } = fake({ 'serve status --json': { ok: true, out: '{}', err: '' } });
    const tailnet = startTailnet({ name: NAME, port: 4747, run });
    assert.equal(tailnet.url, `https://${NAME}:4747/`);
    tailnet.stop();
    tailnet.stop();
    assert.deepEqual(calls, ['serve status --json', 'serve --bg --https=4747 http://127.0.0.1:4747', 'serve --https=4747 off']);
  });

  it('takes over an entry that already sends the port to the same address', () => {
    const { run, calls } = fake({ 'serve status --json': served(4747, 'http://127.0.0.1:4747') });
    startTailnet({ name: NAME, port: 4747, run });
    assert.deepEqual(calls, ['serve status --json']);
  });

  it('refuses a port that tailscale serve uses for something else, and changes nothing', () => {
    const { run, calls } = fake({ 'serve status --json': served(4747, 'http://127.0.0.1:3000') });
    assert.throws(() => startTailnet({ name: NAME, port: 4747, run }), /already uses port 4747 for http:\/\/127\.0\.0\.1:3000/);
    assert.deepEqual(calls, ['serve status --json']);
  });

  it('passes on the reason when tailscale refuses the entry', () => {
    const { run } = fake({
      'serve status --json': { ok: true, out: '', err: '' },
      'serve --bg --https=4747 http://127.0.0.1:4747': { ok: false, out: '', err: 'Access denied: serve config denied' },
    });
    assert.throws(() => startTailnet({ name: NAME, port: 4747, run }), /Access denied/);
  });

  it('reads an empty serve status as a free port', () => {
    assert.equal(servedTarget(NAME, 4747, fake({ 'serve status --json': { ok: true, out: '', err: '' } }).run), null);
  });
});
