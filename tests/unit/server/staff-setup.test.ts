import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isStaffSetupCode, isStaffSetupConfigured } from '@/lib/server/staff-setup';

const code = randomBytes(16).toString('hex');
const env = { OWNER_SETUP_CODE: code };

describe('staff setup code', () => {
  it('accepts only the code the operator supplied', () => {
    expect(isStaffSetupConfigured(env)).toBe(true);
    expect(isStaffSetupCode(code, env)).toBe(true);
    expect(isStaffSetupCode(` ${code}\n`, env)).toBe(true);
    const other = randomBytes(16).toString('hex');
    for (const value of [undefined, null, 1, '', code.slice(0, -1), `${code}0`, other]) {
      expect(isStaffSetupCode(value, env)).toBe(false);
    }
  });

  it('accepts a long code in full', () => {
    const long = randomBytes(64).toString('hex');
    const longEnv = { OWNER_SETUP_CODE: long };
    expect(isStaffSetupConfigured(longEnv)).toBe(true);
    expect(isStaffSetupCode(long, longEnv)).toBe(true);
    expect(isStaffSetupCode(long.slice(0, 100), longEnv)).toBe(false);
  });

  it('stays closed without a code of at least 16 characters', () => {
    const short = code.slice(0, 15);
    for (const unusable of [undefined, '', '   ', short, ` ${short} `]) {
      const unusableEnv = { APP_SECRET: code, OWNER_SETUP_CODE: unusable };
      expect(isStaffSetupConfigured(unusableEnv)).toBe(false);
      expect(isStaffSetupCode(unusable, unusableEnv)).toBe(false);
    }
    expect(isStaffSetupConfigured({ OWNER_SETUP_CODE: code.slice(0, 16) })).toBe(true);
  });
});
