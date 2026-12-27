import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isStaffSetupCode, staffSetupCode } from '@/lib/server/staff-setup';

const env = { APP_SECRET: randomBytes(32).toString('hex') };
const otherEnv = { APP_SECRET: randomBytes(32).toString('hex') };

describe('staff setup code', () => {
  it('accepts the code of this deployment however it is typed', () => {
    const code = staffSetupCode(env);
    expect(code).toMatch(/^([0-9A-F]{5}-){3}[0-9A-F]{5}$/);
    expect(isStaffSetupCode(code, env)).toBe(true);
    expect(isStaffSetupCode(` ${code.toLowerCase().replaceAll('-', ' ')} `, env)).toBe(true);
  });

  it('rejects any other value', () => {
    const code = staffSetupCode(env);
    for (const value of [undefined, null, 1, '', code.slice(0, -1), `${code}0`, staffSetupCode(otherEnv)]) {
      expect(isStaffSetupCode(value, env)).toBe(false);
    }
  });
});
