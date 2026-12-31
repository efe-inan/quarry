import type { PresetDefinition } from '../types';

export const BLANK_PRESET: PresetDefinition = {
  id: 'blank',
  name: 'Blank Canvas',
  description: 'Clean public schema ready for greenfield modeling or pasting SQL DDL.',
  schemaSql: '',
  seed: async () => {},
  expectedRowCounts: {},
  diagnosticQueries: [],
};
