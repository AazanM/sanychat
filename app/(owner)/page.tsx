import Link from 'next/link';
import { listCampaigns, scopeLabel } from '@/lib/campaigns';
import { connectionStatus } from '@/lib/status';
import { Canvas } from '@/components/canvas';
import { Brand } from '@/components/brand';
import { StepIcon } from '@/components/step-icon';
import { draft, enabled, titles } from '@/components/flow-data';
import { toggleCampaign } from './actions';

const example = {
  ...draft(),
  keywords: 'guide',
  public_reply_enabled: true,
  public_reply_variants: 'Just sent it, {username}!',
  opening_dm_enabled: true,
  opening_dm_text: 'Want the studio lighting guide?',
  opening_dm_button: 'Send it to me',
  dm_message: 'Here’s your guide, {username}. Enjoy the shoot!',
  link_label_0: 'Get the guide',
  link_url_0: 'https://example.com/guide',
};
export default async function Campaigns() {
  const [campaigns, status] = await Promise.all([listCampaigns(), connectionStatus()]);
  return (
    <>
      <Brand />
      <div className="page-head">
        <div>
          <h1>Campaigns</h1>
          <p>Turn Instagram comments into direct messages.</p>
        </div>
        <Link className="button primary" href={status.instagram ? '/new' : '/setup'}>
          {status.instagram ? '＋ New campaign' : 'Connect Instagram'}
        </Link>
      </div>
      {status.instagram && !status.webhook && (
        <p className="notice">
          Finish <Link href="/setup">Instagram setup</Link> to receive new comments.
        </p>
      )}
      {campaigns.length ? (
        <div className="campaign-grid">
          {campaigns.map((c) => {
            const flow = draft(c, []);
            return (
              <article className="sheet" key={c.id}>
                <Link href={'/' + c.id} className="open-flow" aria-label={'View ' + c.name}>
                  {titles.map(
                    (title, i) =>
                      enabled(flow, i) && (
                        <span className="summary-node" key={title}>
                          <StepIcon index={i} />
                          {title}
                        </span>
                      ),
                  )}
                </Link>
                <div className="caption">
                  <div>
                    <h2>
                      <Link href={'/' + c.id}>{c.name}</Link>
                    </h2>
                    <p>
                      @{c.username} · {scopeLabel[c.scope]} ·{' '}
                      {c.any_comment ? 'Any comment' : c.keywords.join(', ')}
                    </p>
                  </div>
                  <form action={toggleCampaign.bind(null, c.id, !c.active)}>
                    <button
                      className="switch"
                      role="switch"
                      aria-checked={c.active}
                      aria-label={'Enable ' + c.name}
                    >
                      {c.active ? 'On' : 'Off'}
                    </button>
                  </form>
                  <Link className="button" href={'/' + c.id + '/edit'}>
                    Edit
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <article className="sheet example">
          <div className="sample">
            <mark>Example</mark> Studio lighting guide
          </div>
          <Canvas d={example} />
          <div className="caption">
            <div>
              <h2>Build your first campaign</h2>
              <p>
                {!status.instagram && 'Connect Instagram, then choose a post and a keyword. '}In this example,
                a comment with “guide” starts a conversation and delivers a download link.
              </p>
            </div>
          </div>
        </article>
      )}
    </>
  );
}
