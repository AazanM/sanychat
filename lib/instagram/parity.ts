import { createHmac } from 'node:crypto';

export function openingDmEligible(campaign: any) {
  return Boolean(campaign.opening_dm_enabled && campaign.opening_dm_text?.trim() && campaign.opening_dm_button?.trim());
}

export function parsePostbackPayload(payload: string) {
  const match = /^(reveal|followcheck|follow):([^:]+)(?::([^:]+))?$/.exec(payload);
  if (!match) return null;
  const [, kind, campaignId, tail] = match;
  return { kind, campaignId, marker: tail || null, fromOpeningDm: tail === 'open' };
}

export function followRecheckDelays(delays: number[] | null | undefined) {
  return delays?.length ? delays.map(Number) : [20, 40];
}

export function hashRecipientId(id: string, secret: string) {
  return createHmac('sha256', secret).update(`recipient:${id}`).digest('base64url').slice(0, 22);
}

export function isFollowUpEnabled(campaign: any) {
  return campaign.follow_up_enabled ?? Boolean(campaign.follow_up_text);
}

export function renderMessageWithoutLink(message: string, username?: string | null) {
  return message.replace(/\{username\}/gi, username ?? 'there').replace(/\s*\{link\}\s*/gi, ' ').trim();
}

export function trackedLinkButtons(links: any[], label: string | null | undefined, userId: string, secret: string, base: string) {
  const recipient = hashRecipientId(userId, secret);
  return links.slice(0, 3).map((link, index) => ({
    type: 'web_url',
    url: `${base}/r/${link.slug}?r=${recipient}`,
    title: String((index === 0 ? label : link.label) || link.label || 'Open link').slice(0, 20),
  }));
}
