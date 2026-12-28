import { useLayoutEffect, useRef } from 'react';
import {
  buttons,
  enabled,
  lines,
  promptText,
  sample,
  scopes,
  titles,
  type Draft,
  waitTime,
} from './flow-data';

function Post() {
  return (
    <svg viewBox="0 0 210 105" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="210" height="105" fill="#cfe64b" />
      <g transform="translate(154 54) rotate(18)">
        {Array.from({ length: 12 }, (_, i) => (
          <ellipse key={i} cy="-40" rx="13" ry="43" fill="#fffce9" transform={`rotate(${30 * i})`} />
        ))}
        <circle r="25" fill="#ff9d56" />
        <path
          d="M-10 3q10 15 20 0M-6 -8v4m12-4v4"
          fill="none"
          stroke="#171712"
          strokeLinecap="round"
          strokeWidth="3"
        />
      </g>
      <path d="M0 62Q51 48 72 105H0Z" fill="#f4a46d" />
      <path d="M44 79q27-2 28-28 1 26 28 28-27 1-28 27-1-26-28-27" fill="#171712" />
    </svg>
  );
}
export function StepBody({
  d,
  i,
  caption,
  fanned = false,
}: {
  d: Draft;
  i: number;
  caption?: string;
  fanned?: boolean;
}) {
  const words = lines(d.keywords),
    replies = lines(d.public_reply_variants),
    links = buttons(d);
  if (!enabled(d, i))
    return (
      <span className="add">
        ＋ Add {titles[i].toLowerCase().replace('dm', 'DM')}
        <i className="out" />
      </span>
    );
  switch (i) {
    case 0:
      return (
        <span className="trigger">
          <span className="post">
            <b>{caption || scopes[d.scope]}</b>
            <Post />
          </span>
          <span className="comment">
            <span className="avatar">M</span>
            <span>
              <b>mira</b>
              <span className="excerpt">
                {d.any_comment ? (
                  'Any comment'
                ) : words.length ? (
                  <>
                    {words.slice(0, 2).map((w, j) => (
                      <mark key={j}>{w} </mark>
                    ))}
                    {words.length > 2 && ' +' + (words.length - 2)}
                  </>
                ) : (
                  <mark>Keyword</mark>
                )}
              </span>
            </span>
            <i className="out" />
          </span>
        </span>
      );
    case 1:
      return (
        <span className={'thread' + (fanned ? ' spread' : '')}>
          {(replies.length ? replies : ['Write a reply…']).slice(0, fanned ? 3 : 1).map((r, j) => (
            <span className="reply" key={j}>
              <span className="avatar">S</span>
              <span className="excerpt">{sample(r)}</span>
              {!j && <i className="out" />}
            </span>
          ))}
          {replies.length > 1 && <small>{replies.length} options</small>}
        </span>
      );
    case 2:
      return (
        <span className="bubble">
          <span className="excerpt">{sample(d.opening_dm_text) || 'Write an opening DM…'}</span>
          <span className="tap">
            {d.opening_dm_button || 'Button label'}
            <i className="out" />
          </span>
        </span>
      );
    case 3:
      return (
        <span className="gate">
          <span className="fork">
            <b>
              Following <i className="out" />
            </b>
            <b>Not yet</b>
          </span>
          <svg
            width="38"
            height="65"
            viewBox="0 0 38 65"
            fill="none"
            stroke="currentColor"
            strokeDasharray="4 3"
            strokeWidth="1.6"
            aria-hidden
          >
            <path d="M10 1H24Q34 1 34 11V50Q34 61 24 61H10" />
            <circle cx="10" cy="1" r="4" fill="var(--lime)" />
            <path d="m16 55-7 6 7 6" strokeDasharray="none" />
          </svg>
          <span className="prompt">
            <span className="excerpt">{sample(d.follow_prompt_text) || promptText}</span>
            <strong>{d.follow_prompt_button || "I'm following"}</strong>
          </span>
        </span>
      );
    case 4:
      return (
        <span className="message">
          <span className="excerpt">{sample(d.dm_message) || 'Write your main DM…'}</span>
          {links.length ? (
            links.map((link, j) => (
              <span className="link-row" key={j}>
                <b>{link.label || 'Open link'}</b>
                <small>{link.domain || 'Add URL'}</small>↗<i className="out" />
              </span>
            ))
          ) : (
            <i className="out" />
          )}
        </span>
      );
    case 5:
      return (
        <span className="ticket">
          <strong>
            {waitTime(d.follow_up_delay_minutes).value}
            <small> {waitTime(d.follow_up_delay_minutes).unit}</small>
          </strong>
          <span className="excerpt">{sample(d.follow_up_text) || 'Write a follow-up…'}</span>
        </span>
      );
  }
}
export function Phone({ d, user, step }: { d: Draft; user: string; step: number }) {
  const screen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = screen.current;
    const active = el?.querySelector<HTMLElement>('[data-preview="' + step + '"]');
    if (el) el.scrollTop = active ? active.offsetTop - 32 : 0;
  }, [step, d]);
  return (
    <section className="phone" aria-label="Commenter preview">
      <div className="speaker" />
      <b>@{user}</b>
      <div ref={screen} className="screen" tabIndex={0}>
        <small>Comments</small>
        <p>
          <b>mira </b>
          {d.any_comment ? 'Love this!' : lines(d.keywords)[0] || 'Keyword'}
        </p>
        {d.public_reply_enabled && (
          <p className="response">
            <b>{user} </b>
            {sample(lines(d.public_reply_variants)[0] || '…')}
          </p>
        )}
        <small>Direct messages</small>
        {d.opening_dm_enabled && (
          <div data-preview="2">
            {sample(d.opening_dm_text) || '…'}
            <strong>{d.opening_dm_button || 'Button label'}</strong>
          </div>
        )}
        {d.follow_gate && (
          <>
            <small>If Mira isn’t following</small>
            <div data-preview="3">
              {sample(d.follow_prompt_text) || promptText}
              <strong>{d.follow_prompt_button || "I'm following"}</strong>
            </div>
            <small>Once following</small>
          </>
        )}
        <div data-preview="4">
          {sample(d.dm_message) || 'Your message…'}
          {buttons(d).map((b, j) => (
            <strong key={j}>{b.label || 'Open link'} ↗</strong>
          ))}
        </div>
        {d.follow_up_enabled && (
          <>
            <small>
              After {waitTime(d.follow_up_delay_minutes).value} {waitTime(d.follow_up_delay_minutes).unit}
            </small>
            <div data-preview="5">{sample(d.follow_up_text) || '…'}</div>
          </>
        )}
      </div>
    </section>
  );
}
