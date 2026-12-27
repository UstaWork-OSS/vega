import { timingSafeEqual } from 'node:crypto';
import { db } from '@/lib/db';
import { appKey } from '@/lib/secret';

type Env = Record<string, string | undefined>;

const CODE_LENGTH = 20;

let announced = false;

function rawSetupCode(env?: Env): string {
  return appKey('staff-setup', 32, env).toString('hex').slice(0, CODE_LENGTH);
}

/** The code that lets the restaurant's owner create the first account. */
export function staffSetupCode(env?: Env): string {
  return (rawSetupCode(env).match(/.{5}/g) ?? []).join('-').toUpperCase();
}

export function isStaffSetupCode(value: unknown, env?: Env): boolean {
  if (typeof value !== 'string' || value.length > 64) return false;
  const actual = Buffer.from(value.replace(/[\s-]/g, '').toLowerCase(), 'utf8');
  const expected = Buffer.from(rawSetupCode(env), 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * True while there is no staff account at all. The first time it is, the setup
 * code is written to the server log, which only the site's operator can read.
 */
export async function isStaffSetupOpen(): Promise<boolean> {
  const res = await db().query<{ present: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM staff_users) AS present`,
  );
  const open = res.rows[0]?.present === false;
  if (open && !announced) {
    announced = true;
    console.info(
      `No staff account exists yet. Open /signup and create the owner's account with this setup code: ${staffSetupCode()}`,
    );
  }
  return open;
}

/** For the server's start: writes the code when it is needed and never throws. */
export async function announceStaffSetup(): Promise<void> {
  try {
    await isStaffSetupOpen();
  } catch {
    console.warn('Staff setup could not be checked at start; opening /signup checks it again.');
  }
}
