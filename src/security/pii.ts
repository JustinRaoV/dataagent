const PHONE_RE = /1[3-9]\d{9}/g;
const ID_CARD_RE = /\d{17}[\dXx]/g;
const PLATE_RE = /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤川青藏琼宁][A-Z][A-Z0-9]{5,6}/g;
const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/g;

const GEO_COLUMN_PATTERNS = ['lat', 'lng', 'lon', 'longitude', 'latitude'];

export function maskPii(text: string, hasGeoRaw = false): string {
  let result = text;

  result = result.replace(PHONE_RE, (m) => m.slice(0, 3) + '****' + m.slice(7));
  result = result.replace(ID_CARD_RE, (m) => m.slice(0, 6) + '********' + m.slice(14));
  result = result.replace(PLATE_RE, (m) => m.slice(0, 2) + '***' + m.slice(5));
  result = result.replace(VIN_RE, (m) => m.slice(0, 4) + '*********' + m.slice(13));

  return result;
}

function isGeoColumn(key: string): boolean {
  const lower = key.toLowerCase();
  return GEO_COLUMN_PATTERNS.some((p) => lower.includes(p));
}

function truncateGps(value: number): number {
  return Math.round(value * 100) / 100;
}

export function maskResultRows(
  rows: Record<string, unknown>[],
  hasGeoRaw = false,
): Record<string, unknown>[] {
  return rows.map((row) => {
    const masked: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (typeof value === 'string') {
        masked[key] = maskPii(value, hasGeoRaw);
      } else if (typeof value === 'number' && isGeoColumn(key) && !hasGeoRaw) {
        masked[key] = truncateGps(value);
      } else {
        masked[key] = value;
      }
    }
    return masked;
  });
}
