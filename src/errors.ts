/**
 * Turns SDK and transport failures into readable CLI messages.
 *
 * The SDK rejects unknown symbols with a RangeError that tells library users to
 * call `refreshAssetMetadata()`, and some transport failures reject with plain
 * objects that would otherwise print as `[object Object]`.
 */

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    return cleanSdkHint(error.message);
  }
  if (typeof error === 'string') {
    return cleanSdkHint(error);
  }
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    for (const key of ['message', 'error', 'msg', 'response']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) {
        return cleanSdkHint(value);
      }
    }
    const response = record['response'];
    if (response && typeof response === 'object') {
      const data = (response as Record<string, unknown>)['data'];
      if (typeof data === 'string' && data.trim()) {
        return cleanSdkHint(data);
      }
    }
    try {
      const json = JSON.stringify(error);
      if (json && json !== '{}') {
        return json;
      }
    } catch {
      // Circular structures fall through to String().
    }
  }
  return String(error);
}

function cleanSdkHint(message: string): string {
  const unknown = message.match(/Unknown Hyperliquid asset "([^"]*)"/);
  if (unknown) {
    return (
      'Unknown Hyperliquid symbol "' + unknown[1] +
      '". Use a perpetual such as BTC or kPEPE, or a HIP-3 market such as xyz:TSLA.'
    );
  }
  return message.replace(/\s*Call refreshAssetMetadata\(\) after a new listing\./g, '').trim();
}
