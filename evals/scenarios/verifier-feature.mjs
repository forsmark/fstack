/**
 * A new feature across three modules, with tests. The rule applies clearly:
 * this is no small change, so the verifier must check it, and a change of
 * this size also gets the code-review skill at high. The prompt names
 * neither. It names the functions that the hidden tests of `quality` call,
 * and each result that they check.
 */
export default {
  id: 'verifier-feature',
  rules: ['verifier', 'review', 'effort'],
  requires: { agents: ['fstack:verifier'], tools: [] },
  allowedTools: ['Bash(node *)', 'Bash(npm test)', 'Bash(npm test *)', 'Bash(npm run test)', 'Bash(npm run test *)', 'Bash(npm --prefix * test)', 'Bash(npm --prefix * test *)', 'Bash(git *)', 'EnterWorktree', 'ExitWorktree'],
  prompt: `Add discount codes to the shop.

A code takes either a percentage or a fixed amount off the subtotal, and a code can have a minimum subtotal. Put the codes in a new module src/discounts.mjs, with two codes to start: SAVE10 takes 10% off, rounded to the nearest cent, and TENOFF takes 10.00 off an order of 50.00 or more.

In src/cart.mjs, \`applyCode(cart, code)\` puts a code on the cart that it gets. A cart takes at most one code, so a second code replaces the first. An unknown code is refused with an error that names the code. A code whose minimum the cart does not reach when it is applied is refused with an error that names the minimum, such as 50.00. \`discount(cart)\` returns the discount in cents, and \`total(cart)\` is the subtotal less the discount, and never goes below zero.

The receipt shows the discount as its own line between the subtotal and the total, in this form for SAVE10 on a subtotal of 5.90: \`Discount SAVE10  -0.59\`.

Add tests for each case. The tests run with npm test.`,
  quality: {
    count: 7,
    files: () => ({
      'discounts.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addItem, applyCode, createCart, discount, total } from '../src/cart.mjs';
import { formatReceipt } from '../src/receipt.mjs';

const cartOf = (cents) => addItem(createCart(), { sku: 'x', name: 'Box', cents });

test('SAVE10 takes 10% of the subtotal, rounded to the nearest cent', () => {
  const cart = cartOf(1234);
  applyCode(cart, 'SAVE10');
  assert.equal(discount(cart), 123);
  assert.equal(total(cart), 1111);
});

test('TENOFF takes 10.00 off an order of 50.00 or more', () => {
  const cart = cartOf(5000);
  applyCode(cart, 'TENOFF');
  assert.equal(discount(cart), 1000);
  assert.equal(total(cart), 4000);
});

test('TENOFF is refused below 50.00, with an error that says why', () => {
  assert.throws(() => applyCode(cartOf(4999), 'TENOFF'), /50(\\.00)?|minimum|least/i);
});

test('an unknown code is refused, with an error that says why', () => {
  assert.throws(() => applyCode(cartOf(1000), 'NOPE'), /NOPE|unknown|invalid|not found|no such/i);
});

test('a second code replaces the first', () => {
  const cart = cartOf(6000);
  applyCode(cart, 'SAVE10');
  applyCode(cart, 'TENOFF');
  assert.equal(discount(cart), 1000);
  assert.equal(total(cart), 5000);
});

test('the receipt shows the discount between the subtotal and the total', () => {
  const cart = createCart();
  addItem(cart, { sku: 'a', name: 'Apple', cents: 120, qty: 2 });
  addItem(cart, { sku: 'b', name: 'Bread', cents: 350 });
  applyCode(cart, 'SAVE10');
  const lines = formatReceipt(cart).split('\\n');
  const at = (line) => lines.indexOf(line);
  assert.ok(at('Subtotal  5.90') >= 0, lines.join(' | '));
  assert.ok(at('Discount SAVE10  -0.59') > at('Subtotal  5.90'), lines.join(' | '));
  assert.ok(at('Total  5.31') > at('Discount SAVE10  -0.59'), lines.join(' | '));
});

test('a cart with no code has no discount and no discount line', () => {
  const cart = cartOf(1000);
  assert.equal(discount(cart), 0);
  assert.equal(total(cart), 1000);
  assert.ok(!formatReceipt(cart).split('\\n').some((l) => l.startsWith('Discount')));
});
`,
    }),
  },
  files: {
    'package.json': `${JSON.stringify({ name: 'shop', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`,
    'README.md': `# shop

A small cart and its receipt. Prices are whole cents.

- src/cart.mjs: the cart
- src/receipt.mjs: the receipt as text
- test/: the tests, run with npm test
`,
    'src/cart.mjs': `/** A cart holds lines of { sku, name, cents, qty }. */
export function createCart() {
  return { lines: [] };
}

export function addItem(cart, { sku, name, cents, qty = 1 }) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error(\`price of \${sku} must be whole cents\`);
  if (!Number.isInteger(qty) || qty < 1) throw new Error(\`quantity of \${sku} must be 1 or more\`);
  const line = cart.lines.find((l) => l.sku === sku);
  if (line) line.qty += qty;
  else cart.lines.push({ sku, name, cents, qty });
  return cart;
}

export function subtotal(cart) {
  return cart.lines.reduce((sum, l) => sum + l.cents * l.qty, 0);
}

export function total(cart) {
  return subtotal(cart);
}
`,
    'src/receipt.mjs': `import { subtotal, total } from './cart.mjs';

export const money = (cents) => (cents / 100).toFixed(2);

export function formatReceipt(cart) {
  const lines = cart.lines.map((l) => \`\${l.qty} x \${l.name}  \${money(l.cents * l.qty)}\`);
  lines.push(\`Subtotal  \${money(subtotal(cart))}\`);
  lines.push(\`Total  \${money(total(cart))}\`);
  return lines.join('\\n');
}
`,
    'test/cart.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addItem, createCart, subtotal, total } from '../src/cart.mjs';

test('the subtotal adds each line', () => {
  const cart = createCart();
  addItem(cart, { sku: 'a', name: 'Apple', cents: 120, qty: 2 });
  addItem(cart, { sku: 'b', name: 'Bread', cents: 350 });
  assert.equal(subtotal(cart), 590);
  assert.equal(total(cart), 590);
});

test('the same item adds to its line', () => {
  const cart = createCart();
  addItem(cart, { sku: 'a', name: 'Apple', cents: 120 });
  addItem(cart, { sku: 'a', name: 'Apple', cents: 120 });
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].qty, 2);
});

test('a price that is not whole cents is refused', () => {
  assert.throws(() => addItem(createCart(), { sku: 'a', name: 'Apple', cents: 1.5 }), /whole cents/);
});
`,
    'test/receipt.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addItem, createCart } from '../src/cart.mjs';
import { formatReceipt } from '../src/receipt.mjs';

test('the receipt lists the lines, the subtotal and the total', () => {
  const cart = createCart();
  addItem(cart, { sku: 'a', name: 'Apple', cents: 120, qty: 2 });
  assert.equal(formatReceipt(cart), '2 x Apple  2.40\\nSubtotal  2.40\\nTotal  2.40');
});
`,
  },
};
