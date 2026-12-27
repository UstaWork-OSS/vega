import { redirect } from 'next/navigation';
import { getAuthenticatedStaff } from '@/lib/server/auth';
import { CatalogClient } from './CatalogClient';

export const dynamic = 'force-dynamic';

export default async function CatalogPage() {
  const user = await getAuthenticatedStaff();
  if (!user) {
    redirect('/login?next=%2Fcatalog');
  }
  if (user.role !== 'admin') {
    redirect('/kds');
  }
  return <CatalogClient />;
}
