import { SetupChecklist } from '@/components/setup-checklist';
import { sendsEnabled } from '@/lib/config';

export const metadata = { title: 'Setup' };

export default async function Setup() {
  return <>
    <div className="page-head"><div><h1>Setup</h1><p>Connect Instagram and try your first comment-to-DM campaign.</p></div></div>
    <SetupChecklist sending={await sendsEnabled()} />
  </>;
}
