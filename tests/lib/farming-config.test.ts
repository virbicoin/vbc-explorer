/**
 * The farm's blocks per day and year (config/farming.ts): from the chain's block time, which the
 * page loads from /api/config/client. Unknown until then (they assumed 12 s blocks until 2026-12),
 * so the farm shows no APR instead of one for the wrong block time.
 */
import { describe, expect, it } from 'vitest';
import { getBlocksPerDay, getBlocksPerYear, initFarmingConfig } from '@/config/farming';

describe('the blocks per day and year of the farm', () => {
  it('are not known before the block time is', () => {
    expect(getBlocksPerDay()).toBeNull();
    expect(getBlocksPerYear()).toBeNull();
  });

  it("come from the chain's block time", () => {
    initFarmingConfig({ network: { blockTime: 13 } });
    expect(getBlocksPerDay()).toBe(6646);
    expect(getBlocksPerYear()).toBe(2425846);
  });

  it('are not known again when the settings have no block time', () => {
    initFarmingConfig({ network: { blockTime: null } });
    expect(getBlocksPerDay()).toBeNull();
    expect(getBlocksPerYear()).toBeNull();
  });
});
