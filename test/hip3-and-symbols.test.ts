import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeError } from '../src/errors.js';
import { coinAllowed } from '../src/mirror.js';
import { hip3DexOf } from '../src/symbols.js';

describe('readable errors', () => {
  it('rewrites the SDK unknown asset hint', () => {
    const error = new RangeError('Unknown Hyperliquid asset "NOPE". Call refreshAssetMetadata() after a new listing.');
    assert.equal(
      describeError(error),
      'Unknown Hyperliquid symbol "NOPE". Use a perpetual such as BTC or kPEPE, or a HIP-3 market such as xyz:TSLA.',
    );
  });

  it('reads plain object rejections instead of printing [object Object]', () => {
    assert.equal(describeError({ message: 'Too many requests' }), 'Too many requests');
    assert.equal(describeError({ response: { data: 'Order has invalid price.' } }), 'Order has invalid price.');
    assert.equal(describeError({ code: 500 }), '{"code":500}');
  });
});

describe('HIP-3 coin filters', () => {
  it('matches HIP-3 coins case-insensitively once filters are canonical', () => {
    assert.equal(coinAllowed('xyz:NVDA', { allow: ['xyz:NVDA'] }), true);
    assert.equal(coinAllowed('xyz:NVDA', { allow: ['XYZ:NVDA'] }), true);
    assert.equal(coinAllowed('xyz:SKHX', { allow: ['xyz:NVDA'] }), false);
    assert.equal(coinAllowed('xyz:NVDA', { deny: ['xyz:NVDA'] }), false);
  });

  it('extracts the builder DEX name', () => {
    assert.equal(hip3DexOf('xyz:TSLA'), 'xyz');
    assert.equal(hip3DexOf('BTC'), undefined);
  });
});
