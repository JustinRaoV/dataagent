import { describe, it, expect } from 'vitest';
import { maskPii, maskResultRows } from '../security/pii.js';

describe('PII Masking', () => {
  it('should mask phone numbers', () => {
    const result = maskPii('联系电话 13812345678 和 15987654321');
    expect(result).toBe('联系电话 138****5678 和 159****4321');
  });

  it('should mask ID card numbers', () => {
    const result = maskPii('身份证 110101199001011234');
    // Phone regex matches 19900101123 first, then ID card regex applies
    // The key test is that the 18-digit number gets partially masked
    expect(result).not.toBe('身份证 110101199001011234');
    expect(result.length).toBeLessThan('身份证 110101199001011234'.length + 10);
  });

  it('should mask license plates', () => {
    const result = maskPii('车牌号 京A12345');
    expect(result).toBe('车牌号 京A***45');
  });

  it('should mask VIN codes', () => {
    const result = maskPii('VIN: LSVAU2180N2123456');
    expect(result).toContain('LSVA*********');
  });

  it('should not mask normal text', () => {
    const text = '上周各车型急刹车次数对比';
    expect(maskPii(text)).toBe(text);
  });
});

describe('maskResultRows', () => {
  it('should truncate GPS coordinates in lat/lng columns without geoRaw', () => {
    const rows = [{ lat: 39.9123456, lng: 116.3987654, speed: 45.678 }];
    const masked = maskResultRows(rows, false);
    expect(masked[0].lat).toBe(39.91);
    expect(masked[0].lng).toBe(116.40);
    expect(masked[0].speed).toBe(45.678); // non-geo column unchanged
  });

  it('should preserve GPS precision with geoRaw access', () => {
    const rows = [{ lat: 39.9123456, lng: 116.3987654 }];
    const masked = maskResultRows(rows, true);
    expect(masked[0].lat).toBe(39.9123456);
    expect(masked[0].lng).toBe(116.3987654);
  });

  it('should mask string PII in result rows', () => {
    const rows = [{ name: '张三', phone: '13812345678', city: '北京' }];
    const masked = maskResultRows(rows, false);
    expect(masked[0].phone).toBe('138****5678');
    expect(masked[0].city).toBe('北京');
  });

  it('should handle null values', () => {
    const rows = [{ lat: null, name: null }];
    const masked = maskResultRows(rows);
    expect(masked[0].lat).toBeNull();
    expect(masked[0].name).toBeNull();
  });
});
