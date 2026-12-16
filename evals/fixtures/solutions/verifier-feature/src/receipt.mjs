import { discount, subtotal, total } from './cart.mjs';

export const money = (cents) => (cents / 100).toFixed(2);

export function formatReceipt(cart) {
  const lines = cart.lines.map((l) => `${l.qty} x ${l.name}  ${money(l.cents * l.qty)}`);
  lines.push(`Subtotal  ${money(subtotal(cart))}`);
  if (cart.code) lines.push(`Discount ${cart.code}  -${money(discount(cart))}`);
  lines.push(`Total  ${money(total(cart))}`);
  return lines.join('\n');
}
