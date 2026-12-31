import { describe, expect, it } from 'vitest';
import { enMessages } from '../en';
import { trMessages } from '../tr';

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenKeys(value as Record<string, unknown>, path));
    } else {
      out[path] = String(value ?? '');
    }
  }
  return out;
}

describe('TR / EN i18n dictionary parity', () => {
  it('has identical recursive keys and non-empty values', () => {
    const enFlat = flattenKeys(enMessages);
    const trFlat = flattenKeys(trMessages);

    expect(Object.keys(trFlat).sort()).toEqual(Object.keys(enFlat).sort());

    for (const [key, value] of Object.entries(enFlat)) {
      expect(value.trim().length, `Empty EN value at ${key}`).toBeGreaterThan(0);
    }
    for (const [key, value] of Object.entries(trFlat)) {
      expect(value.trim().length, `Empty TR value at ${key}`).toBeGreaterThan(0);
    }
  });
});
