/**
 * Block and uncle rewards around a block where the reward steps down, as a file of worked cases.
 * The amounts were computed from the written rule, not taken from a client, and the node clients
 * and the pool of the chain the file describes test the same file; the pinned hash keeps this copy
 * the same as theirs.
 *
 * Nothing about that chain is in the code under test: the schedule is built from the file's own
 * numbers, the way config.json's `rewards` gives them to the explorer.
 */
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  blockRewardWei,
  calculateUncleIssuanceWei,
  getNextRewardChange,
  getUncleRewardWei,
  minerRewardWei,
  parseRewardSchedule,
} from '@/lib/reward-schedule';

const VECTORS_SHA256 = '05025d487101ad54472b6938bf8ee37e89593e6bbb242d692e30344370c8ba39';

interface RewardVectors {
  forkBlock: number;
  rewardBeforeWei: string;
  rewardAfterWei: string;
  cases: Array<{
    name: string;
    block: number;
    uncles: number[];
    minerWei: string;
    uncleWei: string[];
    issuedWei: string;
  }>;
}

const raw = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'quiche_reward_vectors.json'));
const vectors = JSON.parse(raw.toString('utf8')) as RewardVectors;

// The reward keyed by the first block it applies to, in wei, like a chainspec's blockReward
const schedule = parseRewardSchedule({
  blockReward: {
    '0': `0x${BigInt(vectors.rewardBeforeWei).toString(16)}`,
    [String(vectors.forkBlock)]: `0x${BigInt(vectors.rewardAfterWei).toString(16)}`,
  },
});

describe('shared reward vectors', () => {
  it('is the shared file', () => {
    expect(createHash('sha256').update(raw).digest('hex')).toBe(VECTORS_SHA256);
    expect(vectors.cases.length).toBeGreaterThan(0);
  });

  it('changes the reward at the fork block', () => {
    expect(blockRewardWei(schedule, vectors.forkBlock - 1).toString()).toBe(
      vectors.rewardBeforeWei
    );
    expect(blockRewardWei(schedule, vectors.forkBlock).toString()).toBe(vectors.rewardAfterWei);
    expect(getNextRewardChange(schedule, vectors.forkBlock - 1)?.block).toBe(vectors.forkBlock);
  });

  it.each(vectors.cases)('$name', ({ block, uncles, minerWei, uncleWei, issuedWei }) => {
    expect(uncles).toHaveLength(uncleWei.length);
    // no transactions, so no fees: the block reward plus 1/32 of it per included uncle
    expect(minerRewardWei(schedule, block, uncles.length, 0n).total.toString()).toBe(minerWei);
    expect(uncles.map((uncle) => getUncleRewardWei(schedule, uncle, block).toString())).toEqual(
      uncleWei
    );
    // everything the block creates: its own reward and the issuance for its uncles
    const issued =
      blockRewardWei(schedule, block) + calculateUncleIssuanceWei(schedule, block, uncles);
    expect(issued.toString()).toBe(issuedWei);
  });
});
