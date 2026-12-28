import { Canvas } from '@/components/canvas';
import { draft } from '@/components/flow-data';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { toggleCampaign } from '@/app/(owner)/actions';
import { campaignLinks, getCampaign, scopeLabel } from '@/lib/campaigns';
import { WORKSPACE_ID } from '@/lib/config';
import { query } from '@/lib/db';
import { DeliveryList, type Delivery } from '@/components/delivery-list';

export default async function Campaign({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const campaign = await getCampaign(id);
  if (!campaign) notFound();
  const [links, deliveries, [clicks]] = await Promise.all([
    campaignLinks(id),
    query<Delivery>(
      'SELECT * FROM instagram_dm_logs WHERE workspace_id=$1 AND campaign_id=$2 ORDER BY created_at DESC LIMIT 25',
      [WORKSPACE_ID, id],
    ),
    query<{ count: string }>(
      `SELECT count(*) FROM instagram_link_clicks c JOIN instagram_tracked_links l ON l.id=c.link_id
      WHERE c.workspace_id=$1 AND l.campaign_id=$2`,
      [WORKSPACE_ID, id],
    ),
  ]);
  return (
    <>
      <Link className="back" href="/">
        All campaigns
      </Link>
      <div className="page-head">
        <div>
          <h1>{campaign.name}</h1>
          <p>
            @{campaign.username} / {scopeLabel[campaign.scope]} / {campaign.active ? 'On' : 'Off'}
          </p>
        </div>
        <div className="actions">
          <Link className="button" href={`/${id}/edit`}>
            Edit campaign
          </Link>
          <form action={toggleCampaign.bind(null, id, !campaign.active)}>
            <button className={campaign.active ? '' : 'primary'}>
              {campaign.active ? 'Turn off' : 'Turn on'}
            </button>
          </form>
        </div>
      </div>
      <div className="stack">
        <section className="sheet">
          <Canvas d={draft(campaign, links)} />
          <div className="caption">
            <div className="stack">
              <h2>Messages</h2>
              <p>{campaign.any_comment ? 'Any comment' : `Keywords: ${campaign.keywords.join(', ')}`}</p>
              {campaign.post_url && /^https?:\/\//i.test(campaign.post_url) && (
                <p>
                  <a href={campaign.post_url} rel="noreferrer">
                    View Instagram post
                  </a>
                </p>
              )}
              {campaign.opening_dm_enabled && (
                <p>
                  <strong>Opening DM</strong> {campaign.opening_dm_text}
                </p>
              )}
              <p>
                <strong>DM</strong> {campaign.dm_message}
              </p>
              {!!links.length && (
                <p>
                  {links.map((link) => link.label).join(', ')} / {clicks.count} link clicks
                </p>
              )}
            </div>
          </div>
        </section>
        <section className="panel stack">
          <h2>Recent deliveries</h2>
          <DeliveryList deliveries={deliveries} />
        </section>
      </div>
    </>
  );
}
