import { createHash, timingSafeEqual } from 'node:crypto';
import { db } from '@/lib/db';
import { optionalEnv } from '@/lib/env';

type Env = Record<string, string | undefined>;

const MIN_SETUP_CODE_LENGTH = 16;

let announced = false;

/** The code the operator supplied, or undefined when it is missing or too short. */
function operatorSetupCode(env?: Env): string | undefined {
  const code = optionalEnv('OWNER_SETUP_CODE', env);
  return code !== undefined && code.length >= MIN_SETUP_CODE_LENGTH ? code : undefined;
}

/** Whether the operator supplied a usable setup code. Without one, setup is refused. */
export function isStaffSetupConfigured(env?: Env): boolean {
  return operatorSetupCode(env) !== undefined;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Compares digests, which have one length, so the time taken tells nothing. */
export function isStaffSetupCode(value: unknown, env?: Env): boolean {
  const expected = operatorSetupCode(env);
  if (expected === undefined || typeof value !== 'string') return false;
  return timingSafeEqual(digest(value.trim()), digest(expected));
}

/**
 * True while there is no staff account at all. The first time it is, the log
 * says so and whether setup is possible, never the code itself.
 */
export async function isStaffSetupOpen(): Promise<boolean> {
  const res = await db().query<{ present: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM staff_users) AS present`,
  );
  const open = res.rows[0]?.present === false;
  if (open && !announced) {
    announced = true;
    console.info(
      isStaffSetupConfigured()
        ? 'Owner setup is open: no staff account exists yet.'
        : 'Owner setup is unavailable: no staff account exists and no usable setup code is configured.',
    );
  }
  return open;
}

/** For the server's start: logs the setup status and never throws. */
export async function announceStaffSetup(): Promise<void> {
  try {
    await isStaffSetupOpen();
  } catch {
    console.warn('Staff setup could not be checked at start; opening /signup checks it again.');
  }
}
