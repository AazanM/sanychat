import { CampaignForm } from '@/components/campaign-form';
import { accounts } from '@/lib/campaigns';

export const metadata = { title: 'New campaign' };

export default async function NewCampaign() {
  return (
    <>
      <CampaignForm accounts={await accounts()} />
    </>
  );
}
