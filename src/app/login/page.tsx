import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { dict } from '@/lib/copy';
import { staffLandingPath } from '@/lib/safe-redirect';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { demoAccountsAvailable } from '@/lib/server/staff';
import { LoginClient } from './LoginClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: dict.en.login.title,
};

export default async function LoginPage({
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
  // The hint is optional: the form still shows when this cannot be checked.
  const showDemoAccounts = await demoAccountsAvailable().catch(() => false);
  return <LoginClient nextPath={rawNext ?? null} showDemoAccounts={showDemoAccounts} />;
}
