import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { dict } from '@/lib/copy';
import { staffLandingPath } from '@/lib/safe-redirect';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { isStaffSetupConfigured, isStaffSetupOpen } from '@/lib/server/staff-setup';
import { SignupClient, type SetupState } from './SignupClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: dict.en.signup.title,
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const user = await getAuthenticatedStaff();
  if (user) {
    redirect(staffLandingPath(rawNext, user.role));
  }
  // Without an answer from the database the setup stays closed.
  const setupOpen = await isStaffSetupOpen().catch(() => false);
  let setup: SetupState = 'closed';
  if (setupOpen) setup = isStaffSetupConfigured() ? 'open' : 'unavailable';
  return <SignupClient nextPath={rawNext ?? null} setup={setup} />;
}
