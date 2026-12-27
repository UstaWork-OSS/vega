import { redirect } from 'next/navigation';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { TablesClient } from './TablesClient';

export const dynamic = 'force-dynamic';

export default async function TablesPage() {
  const user = await getAuthenticatedStaff();
  if (!user) {
    redirect('/login?next=%2Ftables');
  }
  if (user.role !== 'admin') {
    redirect('/kds');
  }
  return <TablesClient />;
}
