const MAX_DISPLAY_COLUMNS = 10;

export function formatResultTable(rows: Record<string, unknown>[], maxRows = 50): string {
  if (rows.length === 0) return '*(无数据)*';

  let headers = Object.keys(rows[0]);
  let columnTruncated = false;

  if (headers.length > MAX_DISPLAY_COLUMNS) {
    headers = headers.slice(0, MAX_DISPLAY_COLUMNS);
    columnTruncated = true;
  }

  const displayRows = rows.slice(0, maxRows);

  const formatted = displayRows.map((row) => {
    const cells: Record<string, string> = {};
    for (const h of headers) {
      cells[h] = formatValue(h, row[h]);
    }
    return cells;
  });

  const table = [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...formatted.map((row) => `| ${headers.map((h) => row[h]).join(' | ')} |`),
  ].join('\n');

  const suffixParts: string[] = [];
  if (rows.length > maxRows) suffixParts.push(`共 ${rows.length} 行，已显示前 ${maxRows} 行`);
  if (columnTruncated) suffixParts.push(`共 ${Object.keys(rows[0]).length} 列，已显示前 ${MAX_DISPLAY_COLUMNS} 列`);
  const suffix = suffixParts.length > 0 ? `\n\n*（${suffixParts.join('；')}）*` : '';
  return table + suffix;
}

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '-';

  if (typeof value === 'number') {
    const keyLower = key.toLowerCase();

    if (keyLower.includes('rate') || keyLower.includes('pct') || keyLower.includes('占比')) {
      return `${value.toFixed(2)}%`;
    }

    if (keyLower.includes('mileage') || keyLower.includes('km') || keyLower.includes('里程')) {
      return formatNumber(value, 1) + ' km';
    }

    if (keyLower.includes('speed') || keyLower.includes('kmh') || keyLower.includes('车速')) {
      return value.toFixed(1) + ' km/h';
    }

    if (keyLower.includes('duration') || keyLower.includes('sec') || keyLower.includes('耗时')) {
      return value.toFixed(1) + 's';
    }

    if (keyLower.includes('confidence') || keyLower.includes('置信度')) {
      return value.toFixed(3);
    }

    if (Number.isInteger(value)) {
      return formatNumber(value, 0);
    }

    return formatNumber(value, 2);
  }

  return String(value);
}

function formatNumber(n: number, decimals: number): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}
