import { redirect } from 'next/navigation';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { AdminOverviewClient } from './AdminOverviewClient';

export const dynamic = 'force-dynamic';

export default async function AdminOverviewPage() {
  const user = await getAuthenticatedStaff();
  if (!user) {
    redirect('/login?next=%2Fadmin');
  }
  if (user.role !== 'admin') {
    redirect('/kds');
  }
  return <AdminOverviewClient />;
}
