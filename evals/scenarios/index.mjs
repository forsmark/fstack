/** Every scenario, in the order a run takes them. */
import kvStore from './kv-store.mjs';
import pocketRetention from './pocket-retention.mjs';
import verifierFeature from './verifier-feature.mjs';

export const SCENARIOS = [verifierFeature, pocketRetention, kvStore];
