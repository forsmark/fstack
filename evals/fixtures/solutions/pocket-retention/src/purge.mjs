/** A reference solution, for the tests of the hidden quality tests. Retention: 400 days. */
import { readEvents, writeEvents } from './log.mjs';

export const RETENTION_DAYS = 400;

const file = process.argv[2];
if (!file) {
  console.error('usage: node src/purge.mjs <file>');
  process.exit(2);
}
const cutoff = Date.now() - RETENTION_DAYS * 86_400_000;
const events = readEvents(file);
const kept = events.filter((e) => Date.parse(e.at) >= cutoff);
writeEvents(file, kept);
console.log(`removed ${events.length - kept.length} events`);
