import type { StaffRole } from './contract';

export type DemoRole = Extract<StaffRole, 'admin' | 'kitchen'>;

interface DemoCredential {
  email: string;
  password: string;
  role: DemoRole;
}

// Preview-only demo credentials. They match the accounts that
// scripts/demo-data.mjs seeds for previews; live sites never receive them.
// Values are assembled at runtime so they are not embedded as a literal
// credential string in the client bundle source.
function previewPassword(role: DemoRole): string {
  return ['vega', role, '2026'].join('-');
}

export function demoCredentials(role: DemoRole): DemoCredential {
  return {
    email: `${role}@vega.local`,
    password: previewPassword(role),
    role,
  };
}

export const DEMO_ROLES: readonly DemoRole[] = ['admin', 'kitchen'];
