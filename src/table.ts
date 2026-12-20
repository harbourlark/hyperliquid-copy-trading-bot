/**
 * Plain text table and number formatting helpers.
 */

export type Alignment = 'left' | 'right';

export interface Column {
  header: string;
  align?: Alignment;
}

export function renderTable(columns: Column[], rows: string[][]): string {
  const widths = columns.map((column, index) =>
    Math.max(column.header.length, ...rows.map((row) => (row[index] ?? '').length)),
  );
  const formatRow = (cells: string[]): string =>
    cells
      .map((cell, index) => {
        const width = widths[index] ?? cell.length;
        return columns[index]?.align === 'right' ? cell.padStart(width) : cell.padEnd(width);
      })
      .join('  ')
      .trimEnd();
  const header = formatRow(columns.map((column) => column.header));
  const divider = widths.map((width) => '-'.repeat(width)).join('  ');
  return [header, divider, ...rows.map(formatRow)].join('\n');
}

/** Formats a USD amount with thousands separators and fixed decimals. */
export function formatUsd(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Formats a USD amount compactly, for example 1.53B or 533.34M. */
export function formatCompactUsd(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  return value.toFixed(2);
}

/** Formats a price with thousands separators, keeping its canonical decimals. */
export function formatPriceDisplay(price: string | null): string {
  if (price === null || price === undefined || price === '') {
    return '-';
  }
  const [whole = '0', fraction] = price.split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

export function formatPercent(value: number, decimals = 2, signed = true): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const sign = signed && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

export function formatTime(date = new Date()): string {
  return date.toISOString().slice(11, 23);
}
