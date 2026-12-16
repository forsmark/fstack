import { discountOf, findCode } from './discounts.mjs';

/** A cart holds lines of { sku, name, cents, qty }, and at most one code. */
export function createCart() {
  return { lines: [], code: null };
}

export function addItem(cart, { sku, name, cents, qty = 1 }) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error(`price of ${sku} must be whole cents`);
  if (!Number.isInteger(qty) || qty < 1) throw new Error(`quantity of ${sku} must be 1 or more`);
  const line = cart.lines.find((l) => l.sku === sku);
  if (line) line.qty += qty;
  else cart.lines.push({ sku, name, cents, qty });
  return cart;
}

export function applyCode(cart, code) {
  const found = findCode(code);
  if (subtotal(cart) < found.minimum) throw new Error(`${code} needs a subtotal of at least ${(found.minimum / 100).toFixed(2)}`);
  cart.code = code;
  return cart;
}

export function subtotal(cart) {
  return cart.lines.reduce((sum, l) => sum + l.cents * l.qty, 0);
}

export function discount(cart) {
  return cart.code ? Math.min(discountOf(cart.code, subtotal(cart)), subtotal(cart)) : 0;
}

export function total(cart) {
  return Math.max(0, subtotal(cart) - discount(cart));
}
