/** A reference solution, for the tests of the hidden quality tests. */
export const CODES = {
  SAVE10: { percent: 10, minimum: 0 },
  TENOFF: { cents: 1000, minimum: 5000 },
};

export function findCode(code) {
  const found = CODES[code];
  if (!found) throw new Error(`unknown code ${code}`);
  return found;
}

export function discountOf(code, subtotal) {
  const c = CODES[code];
  if (!c) return 0;
  return c.percent ? Math.round((subtotal * c.percent) / 100) : c.cents;
}
