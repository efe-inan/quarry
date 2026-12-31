import type { PresetDefinition, PresetId } from '../types';
import { BLANK_PRESET } from './blank';
import { ECOMMERCE_ORDERS_PRESET } from './ecommerce-orders';
import { SAAS_BILLING_PRESET } from './saas-billing';

export const PRESETS: Record<PresetId, PresetDefinition> = {
  saas_billing: SAAS_BILLING_PRESET,
  ecommerce_orders: ECOMMERCE_ORDERS_PRESET,
  blank: BLANK_PRESET,
};

export const PRESET_LIST: PresetDefinition[] = [
  SAAS_BILLING_PRESET,
  ECOMMERCE_ORDERS_PRESET,
  BLANK_PRESET,
];

export function getPreset(id: PresetId): PresetDefinition {
  return PRESETS[id];
}
