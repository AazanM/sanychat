import type { Campaign, CampaignLink } from '@/lib/campaigns';

export const titles = [
  'Comment trigger',
  'Public reply',
  'Opening DM',
  'Follow check',
  'Main DM',
  'Follow-up',
];
export const switches = [
  null,
  'public_reply_enabled',
  'opening_dm_enabled',
  'follow_gate',
  null,
  'follow_up_enabled',
] as const;
export const scopes = { account: 'All posts', post: 'One post or reel', 'next-reel': 'Next reel' };
export const promptText = 'Follow us, then tap the button below to get your link.';
export const slots = [0, 1, 2] as const;
export function draft(c?: Campaign, links: CampaignLink[] = [], account = '') {
  return {
    name: c?.name ?? '',
    account_id: c?.account_id ?? account,
    scope: c?.scope ?? 'account',
    media_id: c?.media_id ?? '',
    post_url: c?.post_url ?? '',
    any_comment: c?.any_comment ?? false,
    keywords: c?.keywords.join('\n') ?? '',
    match_mode: c?.match_mode ?? 'whole-word',
    dm_keyword_trigger: c?.dm_keyword_trigger ?? false,
    public_reply_enabled: c?.public_reply_enabled ?? false,
    public_reply_variants: c?.public_reply_variants.join('\n') ?? '',
    opening_dm_enabled: c?.opening_dm_enabled ?? false,
    opening_dm_text: c?.opening_dm_text ?? '',
    opening_dm_button: c?.opening_dm_button ?? '',
    follow_gate: c?.follow_gate ?? false,
    follow_prompt_text: c?.follow_prompt_text ?? '',
    follow_prompt_button: c?.follow_prompt_button ?? '',
    follow_recheck_delays: c?.follow_recheck_delays.join(', ') ?? '',
    dm_message: c?.dm_message ?? '',
    follow_up_enabled: c?.follow_up_enabled ?? false,
    follow_up_text: c?.follow_up_text ?? '',
    follow_up_delay_minutes: String(c?.follow_up_delay_minutes ?? 0),
    link_label_0: links[0]?.label ?? '',
    link_url_0: links[0]?.destination_url ?? '',
    link_label_1: links[1]?.label ?? '',
    link_url_1: links[1]?.destination_url ?? '',
    link_label_2: links[2]?.label ?? '',
    link_url_2: links[2]?.destination_url ?? '',
  };
}
export type Draft = ReturnType<typeof draft>;
export function serialize(d: Draft) {
  const form = new FormData();
  for (const [key, value] of Object.entries(d)) {
    if (d.scope !== 'post' && ['post_url', 'media_id'].includes(key)) continue;
    if (value !== false) form.set(key, value === true ? 'on' : value);
  }
  return form;
}
export const lines = (text: string) =>
  text
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
export const sample = (text: string) =>
  text
    .replace(/\{username\}/gi, 'mira')
    .replace(/\s*\{link\}\s*/gi, ' ')
    .trim();
export const enabled = (d: Draft, i: number) => {
  const key = switches[i];
  return !key || d[key];
};
export function buttons(d: Draft) {
  return slots
    .map((i) => {
      const url = d[`link_url_${i}`].trim(),
        label = d[`link_label_${i}`].trim();
      let domain = '';
      try {
        if (/^https?:\/\//i.test(url)) domain = new URL(url).hostname;
      } catch {}
      return { label, url, domain, slot: i };
    })
    .filter((b) => b.label || b.url);
}
export function validate(d: Draft): [number, string, keyof Draft] | undefined {
  if (!d.name.trim()) return [0, 'Give this campaign a name.', 'name'];
  if (d.scope === 'post' && !/^[\w-]{1,128}$/.test(d.media_id.trim()))
    return [0, 'Choose a post or enter a valid media ID.', 'media_id'];
  if (
    d.scope === 'post' &&
    d.post_url &&
    (!/^https?:\/\//i.test(d.post_url) || !URL.canParse(d.post_url) || d.post_url.length > 2048)
  )
    return [0, 'Enter the media ID manually. The post URL is invalid.', 'media_id'];
  const words = lines(d.keywords),
    replies = lines(d.public_reply_variants);
  if (!d.any_comment && !words.length) return [0, 'Add a keyword or choose Any comment.', 'keywords'];
  if (words.length > 50 || words.some((w) => w.length > 120))
    return [0, 'Use up to 50 keywords of 120 characters each.', 'keywords'];
  if (d.public_reply_enabled && !replies.length)
    return [1, 'Write at least one reply.', 'public_reply_variants'];
  if (replies.length > 20 || replies.some((r) => r.length > 400))
    return [1, 'Use up to 20 replies of 400 characters each.', 'public_reply_variants'];
  if (d.opening_dm_enabled && (!d.opening_dm_text.trim() || !d.opening_dm_button.trim()))
    return [
      2,
      'Add the opening message and button label.',
      d.opening_dm_text.trim() ? 'opening_dm_button' : 'opening_dm_text',
    ];
  const delays = d.follow_recheck_delays
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number);
  if (delays.length > 8 || delays.some((n) => !Number.isInteger(n) || n < 1 || n > 3600))
    return [3, 'Enter up to 8 delays of 1–3600 seconds, separated by commas.', 'follow_recheck_delays'];
  if (!d.dm_message.trim()) return [4, 'Write the main DM.', 'dm_message'];
  const invalidLink = buttons(d).find((b) => !b.domain);
  if (invalidLink)
    return [4, 'Each button needs a valid http or https link.', `link_url_${invalidLink.slot}`];
  if (d.follow_up_enabled && !d.follow_up_text.trim())
    return [5, 'Write the follow-up message.', 'follow_up_text'];
  const n = Number(d.follow_up_delay_minutes);
  if (!Number.isInteger(n) || n < 0 || n > 1440)
    return [5, 'Use a whole number from 0 to 1440 minutes.', 'follow_up_delay_minutes'];
}

/** 1440 -> 24 h, 90 -> 90 min: whole hours read better than minutes. */
export function waitTime(minutes: string): { value: number; unit: 'h' | 'min' } {
  const n = Number(minutes) || 0;
  return n >= 60 && n % 60 === 0 ? { value: n / 60, unit: 'h' } : { value: n, unit: 'min' };
}
