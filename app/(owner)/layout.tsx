import { Rail } from '@/components/rail';
import { requireOwner } from '@/lib/auth';
import { openDashboard, sendsEnabled } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <>
      <Rail sending={await sendsEnabled()} locked={!openDashboard()} />
      <main className="shell main">{children}</main>
    </>
  );
}
