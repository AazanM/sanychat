import { notFound } from 'next/navigation';
import { CampaignForm } from '@/components/campaign-form';
import { accounts, campaignLinks, getCampaign } from '@/lib/campaigns';

export const metadata = { title: 'Edit campaign' };

export default async function EditCampaign({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const campaign = await getCampaign(id);
  if (!campaign) notFound();
  const [available, links] = await Promise.all([accounts(), campaignLinks(id)]);
  return (
    <>
      <CampaignForm accounts={available} campaign={campaign} links={links} />
    </>
  );
}
