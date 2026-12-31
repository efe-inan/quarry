import type { RlsPersonaDefinition, RlsPersonaId } from './types';

export const ACME_TENANT_ID = '11111111-1111-4111-8111-111111111111';
export const GLOBEX_TENANT_ID = '22222222-2222-4222-8222-222222222222';

export const RLS_PERSONAS: Record<RlsPersonaId, RlsPersonaDefinition> = {
  postgres: {
    id: 'postgres',
    pgRole: 'postgres',
    bypassRls: true,
    jwtClaims: null,
    labelKey: 'rls.personas.postgres',
  },
  anon: {
    id: 'anon',
    pgRole: 'anon',
    bypassRls: false,
    jwtClaims: null,
    labelKey: 'rls.personas.anon',
  },
  tenant_acme_member: {
    id: 'tenant_acme_member',
    pgRole: 'authenticated',
    bypassRls: false,
    jwtClaims: {
      sub: 'user_acme_01',
      tenant_id: ACME_TENANT_ID,
      role: 'member',
    },
    labelKey: 'rls.personas.tenant_acme_member',
  },
  tenant_acme_owner: {
    id: 'tenant_acme_owner',
    pgRole: 'authenticated',
    bypassRls: false,
    jwtClaims: {
      sub: 'owner_acme_01',
      tenant_id: ACME_TENANT_ID,
      role: 'owner',
    },
    labelKey: 'rls.personas.tenant_acme_owner',
  },
  tenant_globex_member: {
    id: 'tenant_globex_member',
    pgRole: 'authenticated',
    bypassRls: false,
    jwtClaims: {
      sub: 'user_globex_01',
      tenant_id: GLOBEX_TENANT_ID,
      role: 'member',
    },
    labelKey: 'rls.personas.tenant_globex_member',
  },
};

export const RLS_PERSONA_LIST: RlsPersonaDefinition[] = [
  RLS_PERSONAS.postgres,
  RLS_PERSONAS.anon,
  RLS_PERSONAS.tenant_acme_member,
  RLS_PERSONAS.tenant_acme_owner,
  RLS_PERSONAS.tenant_globex_member,
];
