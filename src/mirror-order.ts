import type { OrderWireInput } from '@siebly/hyperliquid-api';

export interface MirrorWireOrder {
  side: 'buy' | 'sell';
  price: string;
  size: string;
  reduceOnly: boolean;
}

/** Mirror orders are IOC limit orders priced with a slippage allowance, so they fill promptly or cancel. */
export function toOrderWire(coin: string, order: MirrorWireOrder): OrderWireInput {
  return {
    a: coin,
    b: order.side === 'buy',
    p: order.price,
    s: order.size,
    r: order.reduceOnly,
    t: { limit: { tif: 'Ioc' } },
  };
}
