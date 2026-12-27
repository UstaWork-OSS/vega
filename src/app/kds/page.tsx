import { redirect } from 'next/navigation';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { KdsBoardClient } from './KdsBoardClient';

export const dynamic = 'force-dynamic';

export default async function KdsPage() {
  const user = await getAuthenticatedStaff();
  if (!user) {
    redirect('/login?next=%2Fkds');
  }
  return <KdsBoardClient />;
}
