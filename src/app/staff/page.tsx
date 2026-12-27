import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { dict } from '@/lib/copy';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { listStaff } from '@/lib/server/staff';
import { TeamClient } from './_components/TeamClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: dict.en.team.title,
};

export default async function StaffAccountsPage() {
  const user = await getAuthenticatedStaff();
  if (!user) {
    redirect('/login?next=%2Fstaff');
  }
  if (user.role !== 'admin') {
    redirect('/kds');
  }
  const activeStaff = (await listStaff()).filter((member) => member.active);
  return <TeamClient user={user} initialStaff={activeStaff} />;
}
