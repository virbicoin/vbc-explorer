/** displayTokenType(): the explorer's spelling of the token types stored in `tokens.type`. */
import { describe, expect, it } from 'vitest';
import { displayTokenType, isNftTokenType } from '@/lib/contract/erc';

describe('displayTokenType', () => {
  it('spells the ERC / VRC variants one way', () => {
    expect(displayTokenType('ERC20')).toBe('VRC-20');
    expect(displayTokenType('VRC-20')).toBe('VRC-20');
    expect(displayTokenType('ERC721')).toBe('VRC-721');
    expect(displayTokenType('VRC721')).toBe('VRC-721');
    expect(displayTokenType('ERC-1155')).toBe('VRC-1155');
    expect(displayTokenType('VRC1155')).toBe('VRC-1155');
  });

  it('leaves the other types as they are', () => {
    expect(displayTokenType('LP')).toBe('LP');
    expect(displayTokenType('Native')).toBe('Native');
    expect(displayTokenType(undefined)).toBe('');
  });

  it('gives NFT types isNftTokenType() accepts', () => {
    for (const type of ['ERC721', 'VRC721', 'ERC1155']) {
      expect(isNftTokenType(displayTokenType(type))).toBe(true);
    }
    expect(isNftTokenType(displayTokenType('ERC20'))).toBe(false);
  });
});
