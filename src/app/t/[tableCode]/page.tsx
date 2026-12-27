import { GuestMenuClient } from '@/components/GuestMenuClient';

export default async function TableMenuPage({
  params,
}: {
  params: Promise<{ tableCode: string }>;
}) {
  const { tableCode } = await params;
  return <GuestMenuClient initialTableCode={tableCode} />;
}