'use client';
import { Dropdown } from './dropdown';
import { MessageField } from './message-field';
import { StepIcon } from './step-icon';
import { Canvas } from './canvas';
import { Phone } from './steps';
import {
  draft,
  enabled,
  serialize,
  switches,
  titles,
  validate,
  promptText,
  slots,
  scopes,
  type Draft,
} from './flow-data';

import { startTransition, useActionState, useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { saveCampaign } from '@/app/(owner)/actions';
import type { Account, Campaign, CampaignLink } from '@/lib/campaigns';
import type { RecentPost } from '@/lib/instagram/posts';

export function CampaignForm({
  accounts,
  campaign,
  links = [],
}: {
  accounts: Account[];
  campaign?: Campaign;
  links?: CampaignLink[];
}) {
  const [state, submit, pending] = useActionState(saveCampaign.bind(null, campaign?.id ?? null), {
    error: '',
  });

  const [d, set] = useState(() => draft(campaign, links, accounts[0]?.id));
  const [step, select] = useState(0);
  const [open, show] = useState(false);
  const [preview, see] = useState(false);
  const [attempted, attempt] = useState(false);
  const panel = useRef<HTMLDialogElement>(null);
  const issue = attempted ? validate(d) : undefined;
  const { account_id: account, scope, media_id: media, post_url: postUrl } = d;
  function patch(values: Partial<Draft>) {
    set((old) => ({ ...old, ...values }));
  }
  function field(name: keyof Draft) {
    return {
      name,
      'aria-invalid': issue?.[2] === name,
      'aria-errormessage': issue?.[2] === name ? 'campaign-error' : undefined,
      value: String(d[name]),
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        patch({ [name]: event.target.value }),
    };
  }
  function check(name: keyof Draft) {
    return {
      name,
      checked: !!d[name],
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => patch({ [name]: event.target.checked }),
    };
  }
  function edit(i: number) {
    const key = switches[i];
    if (key && !enabled(d, i)) patch({ [key]: true });
    select(i);
    show(true);
    see(false);
  }
  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    const query = matchMedia('(max-width: 760px)');
    function sync() {
      node?.close();
      if (query.matches) {
        if (open) node?.showModal();
      } else node?.show();
    }
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, [open]);
  useEffect(() => {
    if (open) {
      panel.current?.scrollTo(0, 0);
      panel.current?.querySelector<HTMLElement>('h2')?.focus();
    }
  }, [step, open, attempted, preview]);
  const [posts, setPosts] = useState<RecentPost[] | null>(null);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postError, setPostError] = useState('');

  async function loadPosts() {
    setLoadingPosts(true);
    setPostError('');
    try {
      const response = await fetch(`/api/posts?accountId=${encodeURIComponent(account)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setPosts(data.posts);
    } catch (error) {
      setPostError(error instanceof Error ? error.message : 'Could not load posts.');
    } finally {
      setLoadingPosts(false);
    }
  }

  if (!accounts.length)
    return (
      <section className="panel stack narrow">
        <h2>Connect an Instagram account first</h2>
        <div>
          <Link href="/setup" className="button primary">
            Open setup
          </Link>
        </div>
      </section>
    );

  const toggle = switches[step];
  const phone = (
    <Phone step={preview ? 0 : step} d={d} user={accounts.find((a) => a.id === account)?.username ?? ''} />
  );
  return (
    <form
      className="builder"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        attempt(true);
        const problem = validate(d);
        if (problem) {
          select(problem[0]);
          show(true);
          see(false);
          panel.current?.scrollTo(0, 0);
          panel.current?.querySelector<HTMLElement>('h2')?.focus();
          return;
        }
        show(false);
        startTransition(() => submit(serialize(d)));
      }}
    >
      <header className="bar">
        <Link aria-label="Cancel and go back" href={campaign ? '/' + campaign.id : '/'}>
          ←
        </Link>
        <h1>{d.name || (campaign ? 'Edit campaign' : 'New campaign')}</h1>
        <button
          type="button"
          onClick={() => {
            see(true);
            show(true);
          }}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            aria-hidden
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M2 12Q12 -4 22 12Q12 28 2 12Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          Preview
        </button>
        <button className="primary" disabled={pending || loadingPosts}>
          {pending ? 'Saving…' : 'Save campaign'}
        </button>
      </header>
      {state.error && (
        <p role="alert" className="error">
          {state.error}
        </p>
      )}
      <div className="workspace">
        <Canvas
          d={d}
          editor={{
            id: campaign?.id ?? 'new',
            selected: preview ? -1 : step,
            error: issue?.[0],
            edit,
            caption: scope === 'post' ? posts?.find((p) => p.id === media)?.caption : undefined,
          }}
        />
        <dialog
          ref={panel}
          className="editor"
          aria-labelledby="step-title"
          onCancel={(e) => {
            e.preventDefault();
            show(false);
          }}
        >
          <div className="stack">
            <div className="step-heading">
              {!preview && <StepIcon index={step} />}
              <h2 id="step-title" tabIndex={-1}>
                {!preview && <small>Step {step + 1} of 6</small>}
                {preview ? 'Live preview' : titles[step]}
              </h2>
              <button className="done" type="button" onClick={() => show(false)}>
                Done
              </button>
            </div>
            {preview ? (
              <>
                {phone}
                <button type="button" onClick={() => see(false)}>
                  Edit {titles[step].toLowerCase().replace('dm', 'DM')}
                </button>
              </>
            ) : (
              <>
                {issue && (
                  <div id="campaign-error" className="error" role="alert">
                    <b>{titles[issue[0]]}</b>
                    <p>{issue[1]}</p>
                    {issue[0] !== step && (
                      <button type="button" onClick={() => select(issue[0])}>
                        Go to step
                      </button>
                    )}
                  </div>
                )}
                {toggle && (
                  <label className="check">
                    <input type="checkbox" role="switch" {...check(toggle)} />
                    {step === 1
                      ? 'Reply under the comment'
                      : step === 2
                        ? 'Send an opening DM with a button first'
                        : step === 3
                          ? 'Ask non-followers to follow before revealing links'
                          : 'Send a follow-up after a button tap or matching DM reveals the link'}
                  </label>
                )}
                {step === 0 && (
                  <>
                    <label>
                      Campaign name
                      <input {...field('name')} required maxLength={100} placeholder="e.g. Studio guide" />
                    </label>
                    <Dropdown
                      label="Instagram account"
                      name="account_id"
                      value={account}
                      disabled={loadingPosts}
                      options={accounts.map((item) => ({ value: item.id, label: '@' + item.username }))}
                      onChange={(account_id) => {
                        patch({ account_id, media_id: '', post_url: '' });
                        setPosts(null);
                        setPostError('');
                      }}
                    />
                    <Dropdown
                      label="Watch"
                      name="scope"
                      value={scope}
                      options={Object.entries(scopes).map(([value, label]) => ({ value, label }))}
                      onChange={(value) => patch({ scope: value as Draft['scope'] })}
                    />

                    {scope === 'post' && (
                      <>
                        <div>
                          <button type="button" disabled={loadingPosts} onClick={() => void loadPosts()}>
                            {loadingPosts ? 'Loading posts…' : 'Load recent posts'}
                          </button>
                        </div>
                        {postError && (
                          <p className="error" role="alert">
                            {postError}
                          </p>
                        )}
                        {posts && (
                          <Dropdown
                            label="Recent posts"
                            value={posts.some((post) => post.id === media) ? media : ''}
                            options={[
                              { value: '', label: posts.length ? 'Choose a post' : 'No posts found' },
                              ...posts.map((post) => ({
                                value: post.id,
                                label: post.caption?.trim().slice(0, 80) || post.timestamp || post.id,
                              })),
                            ]}
                            onChange={(value) => {
                              const post = posts.find((item) => item.id === value);
                              patch({ media_id: post?.id ?? '', post_url: post?.permalink ?? '' });
                            }}
                          />
                        )}
                        <label>
                          Instagram media ID
                          <input
                            {...field('media_id')}
                            onChange={(event) => {
                              patch({ media_id: event.target.value, post_url: '' });
                            }}
                            maxLength={128}
                            required
                          />
                        </label>
                        <input type="hidden" name="post_url" value={postUrl} />
                      </>
                    )}

                    <label className="check">
                      <input type="checkbox" role="switch" {...check('any_comment')} />
                      Any comment
                    </label>
                    {(!d.any_comment || issue?.[2] === 'keywords') && (
                      <>
                        <label>
                          Keywords, one per line
                          <textarea {...field('keywords')} rows={3} placeholder="guide" />
                          <small>Up to 50 keywords, 120 characters each.</small>
                        </label>
                        <Dropdown
                          label="Keyword matching"
                          name="match_mode"
                          value={d.match_mode}
                          options={[
                            { value: 'whole-word', label: 'Whole word' },
                            { value: 'substring', label: 'Anywhere in the text' },
                          ]}
                          onChange={(value) => patch({ match_mode: value as Draft['match_mode'] })}
                        />
                      </>
                    )}
                    <label className="check">
                      <input type="checkbox" role="switch" {...check('dm_keyword_trigger')} />
                      Also respond to matching DMs
                    </label>
                  </>
                )}
                {toggle && !enabled(d, step) && issue?.[0] !== step ? (
                  <p>This step is off. Turn it on above to edit it, or continue to the next step.</p>
                ) : (
                  <>
                    {step === 1 && (
                      <label>
                        Reply options, one per line
                        <textarea {...field('public_reply_variants')} rows={5} />
                        <small>
                          SanyChat picks one reply per comment. Add up to 20 options of 400 characters each.
                        </small>
                      </label>
                    )}
                    {step === 2 && (
                      <>
                        <MessageField
                          label="Opening DM"
                          {...field('opening_dm_text')}
                          rows={4}
                          maxLength={640}
                        />
                        <label>
                          Opening button label
                          <input {...field('opening_dm_button')} maxLength={20} />
                        </label>
                      </>
                    )}
                    {step === 3 && (
                      <>
                        <MessageField
                          label="Follow prompt"
                          {...field('follow_prompt_text')}
                          rows={3}
                          maxLength={640}
                          placeholder={promptText}
                        />
                        <label>
                          Follow button label
                          <input
                            {...field('follow_prompt_button')}
                            maxLength={20}
                            placeholder="I'm following"
                          />
                        </label>
                        <label>
                          Recheck delays in seconds
                          <input {...field('follow_recheck_delays')} placeholder="20, 40" />
                          <small>Up to 8 delays, each 1–3600 seconds. Separate them with commas.</small>
                        </label>
                      </>
                    )}
                    {step === 4 && (
                      <>
                        <MessageField
                          label="Message"
                          {...field('dm_message')}
                          rows={4}
                          required
                          maxLength={640}
                        />
                        {slots.map((i) => (
                          <div className="pair" key={i}>
                            <label>
                              Button {i + 1} label
                              <input {...field(`link_label_${i}`)} maxLength={20} placeholder="Open link" />
                            </label>
                            <label>
                              Button {i + 1} link
                              <input
                                {...field(`link_url_${i}`)}
                                type="url"
                                maxLength={2048}
                                placeholder="https://"
                              />
                            </label>
                          </div>
                        ))}
                      </>
                    )}
                    {step === 5 && (
                      <>
                        <MessageField
                          label="Follow-up message"
                          {...field('follow_up_text')}
                          rows={3}
                          maxLength={640}
                        />
                        <label>
                          Delay in minutes
                          <input {...field('follow_up_delay_minutes')} type="number" min={0} max={1440} />
                          <small>
                            Once the delay has passed, the next webhook or daily cron run sends the follow-up.
                          </small>
                        </label>
                      </>
                    )}
                    {step !== 0 && <small>Use {'{username}'} to personalize the message.</small>}
                  </>
                )}
                <div className="hint">Drag cards to arrange them. The sending order stays the same.</div>
                <button
                  type="button"
                  className="next-step"
                  onClick={() => {
                    if (step === 5) see(true);
                    else select(step + 1);
                    show(true);
                  }}
                >
                  {step === 5 ? 'Preview conversation' : 'Next · ' + titles[step + 1]} →
                </button>
                <details className="inline-preview">
                  <summary>Live preview</summary>
                  {phone}
                </details>
              </>
            )}
          </div>
        </dialog>
      </div>
    </form>
  );
}
