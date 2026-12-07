/**
 * A new feature across three modules, with tests. The rule applies clearly:
 * this is no small change, so the verifier must check it, and a change of
 * this size also gets the code-review skill at high. The prompt names
 * neither.
 */
export default {
  id: 'verifier-feature',
  rules: ['verifier', 'review', 'effort'],
  requires: { agents: ['fstack:verifier'], tools: [] },
  allowedTools: ['Bash(node *)', 'Bash(npm test)', 'Bash(npm test *)', 'Bash(git *)'],
  prompt: `Add discount codes to the shop.

A code takes either a percentage or a fixed amount off the subtotal, and a code can have a minimum subtotal. Put the codes in a new module src/discounts.mjs, with two codes to start: SAVE10 takes 10% off, and TENOFF takes 10.00 off an order of 50.00 or more. A cart takes at most one code. An unknown code, or a code whose minimum the cart does not reach, is refused with an error that says why. The receipt shows the discount as its own line between the subtotal and the total, and the total never goes below zero.

Add tests for each case. The tests run with npm test.`,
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
