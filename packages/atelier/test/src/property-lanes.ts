// Sets the property-test lanes: a fixed seed and 100 runs on pull requests, a new seed from the
// workflow and 10,000 runs nightly. Seeds and run counts are set here only; the nightly job's
// Vitest timeout bounds its run time.

import { fc } from '@fast-check/vitest';

/** The pull-request seed. Any constant; change it only on purpose. */
const PULL_REQUEST_SEED = 20261207;

if (process.env['PROPERTY_LANE'] === 'nightly') {
  // Number('') is 0, so check the text: an unset seed must fail, not run seed 0 every night.
  const raw = (process.env['PROPERTY_SEED'] ?? '').trim();
  if (!/^-?\d+$/.test(raw)) throw new Error('PROPERTY_SEED must be an integer for nightly');
  fc.configureGlobal({ seed: Number(raw), numRuns: 10_000 });
} else {
  fc.configureGlobal({ seed: PULL_REQUEST_SEED, numRuns: 100 });
}
