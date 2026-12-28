'use server';

import { randomBytes } from 'node:crypto';
import { redirect, notFound } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireOwner } from '@/lib/auth';
import { WORKSPACE_ID } from '@/lib/config';
import { query, tx } from '@/lib/db';
import { rowIdPattern } from '@/lib/instagram/ids';

const lines = (value: FormDataEntryValue | null) =>
  String(value ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const webUrl = z.string().max(2048).url().refine(url => /^https?:\/\//i.test(url), 'Use an http or https link.');
const dataSchema = z.object({
  name: z.string().trim().min(1).max(100),
  account_id: z.string().regex(rowIdPattern),
  scope: z.enum(['account', 'post', 'next-reel']),
  media_id: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]*$/),
  post_url: z.union([z.literal(''), webUrl]),
  any_comment: z.boolean(),
  keywords: z.array(z.string().max(120)).max(50),
  match_mode: z.enum(['whole-word', 'substring']),
  dm_keyword_trigger: z.boolean(),
  public_reply_enabled: z.boolean(),
  public_reply_variants: z.array(z.string().max(400)).max(20),
  opening_dm_enabled: z.boolean(),
  opening_dm_text: z.string().trim().max(640),
  opening_dm_button: z.string().trim().max(20),
  follow_gate: z.boolean(),
  follow_prompt_text: z.string().trim().max(640),
  follow_prompt_button: z.string().trim().max(20),
  follow_recheck_delays: z.array(z.number().int().min(1).max(3600)).max(8),
  dm_message: z.string().trim().min(1).max(640),
  follow_up_enabled: z.boolean(),
  follow_up_delay_minutes: z.number().int().min(0).max(1440),
  follow_up_text: z.string().trim().max(640),
});

const linkSchema = z.object({ label: z.string().trim().max(20), url: webUrl });

export async function saveCampaign(id: string | null, _previous: { error: string }, form: FormData) {
  await requireOwner();
  if (id && !rowIdPattern.test(id)) notFound();
  const input = Object.fromEntries(form);
  const checked = (name: string) => input[name] === 'on';
  const delays = String(input.follow_recheck_delays ?? '').split(',').map(value => value.trim()).filter(Boolean).map(Number);
  const parsed = dataSchema.safeParse({
    ...input, scope: input.scope, media_id: input.media_id ?? '', post_url: input.post_url ?? '',
    keywords: lines(form.get('keywords')), public_reply_variants: lines(form.get('public_reply_variants')),
    any_comment: checked('any_comment'), dm_keyword_trigger: checked('dm_keyword_trigger'),
    opening_dm_enabled: checked('opening_dm_enabled'), public_reply_enabled: checked('public_reply_enabled'),
    follow_gate: checked('follow_gate'), follow_recheck_delays: delays, follow_up_enabled: checked('follow_up_enabled'),
    follow_up_delay_minutes: Number(input.follow_up_delay_minutes || 0),
  });
  if (!parsed.success) return { error: 'Check your campaign fields. Use plain text within the field limits and valid links.' };
  const data = parsed.data;
  if (!data.any_comment && !data.keywords.length) return { error: 'Add a keyword or choose Any comment.' };
  if (data.scope === 'post' && !data.media_id) return { error: 'Select an Instagram post or enter its media ID.' };
  if (data.opening_dm_enabled && (!data.opening_dm_text || !data.opening_dm_button)) {
    return { error: 'Add text and a button label for your opening DM.' };
  }
  if (data.public_reply_enabled && !data.public_reply_variants.length) return { error: 'Add at least one public reply.' };
  if (data.follow_up_enabled && !data.follow_up_text) return { error: 'Add text for your follow-up.' };

  const links: z.infer<typeof linkSchema>[] = [];
  for (const index of [0, 1, 2]) {
    const url = String(input[`link_url_${index}`] ?? '').trim();
    const label = String(input[`link_label_${index}`] ?? '').trim();
    if (!url && !label) continue;
    const link = linkSchema.safeParse({ url, label: label || 'Open link' });
    if (!link.success) return { error: 'Each link button needs a valid http or https address.' };
    links.push(link.data);
  }

  let campaignId: string;
  try {
    campaignId = await tx(async db => {
      const [account] = await db.query('SELECT id FROM instagram_accounts WHERE workspace_id=$1 AND id=$2',
        [WORKSPACE_ID, data.account_id]);
      if (!account) throw new Error('Account unavailable');
      const [current] = id ? await db.query<{
        id: string; account_id: string; scope: string; media_id: string | null; post_url: string | null;
        pending_next_reel: boolean;
      }>('SELECT * FROM instagram_campaigns WHERE workspace_id=$1 AND id=$2 FOR UPDATE', [WORKSPACE_ID, id]) : [];
      if (id && !current) throw new Error('Campaign unavailable');
      const preserveReel = current && data.scope === 'next-reel' && current.scope === data.scope &&
        current.account_id === data.account_id && !current.pending_next_reel;
      const fields = {
        ...data,
        media_id: data.scope === 'post' ? data.media_id : preserveReel ? current.media_id : null,
        post_url: data.scope === 'post' ? data.post_url || null : preserveReel ? current.post_url : null,
        pending_next_reel: data.scope === 'next-reel' && !preserveReel,
        link_button_label: null,
      };
      const keys = Object.keys(fields);
      const args = Object.values(fields);
      const [saved] = current
        ? await db.query<{ id: string }>(`UPDATE instagram_campaigns SET
            ${keys.map((key, index) => `${key}=$${index + 3}`).join(',')},updated_at=now()
            WHERE workspace_id=$1 AND id=$2 RETURNING id`, [WORKSPACE_ID, current.id, ...args])
        : await db.query<{ id: string }>(`INSERT INTO instagram_campaigns(workspace_id,${keys.join(',')})
            VALUES($1,${keys.map((_, index) => `$${index + 2}`).join(',')}) RETURNING id`, [WORKSPACE_ID, ...args]);
      const existing = await db.query<{ id: string; label: string; destination_url: string }>(
        'SELECT id,label,destination_url FROM instagram_tracked_links WHERE workspace_id=$1 AND campaign_id=$2 AND position>=0 ORDER BY position',
        [WORKSPACE_ID, saved.id],
      );
      if (existing.length !== links.length || existing.some((link, index) =>
        link.label !== links[index].label || link.destination_url !== links[index].url)) {
        // Keep links in previously delivered DMs valid.
        await db.query('UPDATE instagram_tracked_links SET position=-1 WHERE workspace_id=$1 AND campaign_id=$2', [WORKSPACE_ID, saved.id]);
        for (const [position, link] of links.entries()) {
          await db.query(`INSERT INTO instagram_tracked_links(workspace_id,campaign_id,slug,label,destination_url,position)
            VALUES($1,$2,$3,$4,$5,$6)`, [WORKSPACE_ID, saved.id, randomBytes(6).toString('base64url'), link.label, link.url, position]);
        }
      }
      return saved.id;
    });
  } catch {
    return { error: 'Could not save this campaign. Check the connected account and try again.' };
  }
  revalidatePath('/');
  redirect(`/${campaignId}`);
}

export async function toggleCampaign(id: string, active: boolean) {
  await requireOwner();
  if (!rowIdPattern.test(id)) notFound();
  await query('UPDATE instagram_campaigns SET active=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',
    [WORKSPACE_ID, id, active]);
  revalidatePath('/');
  revalidatePath(`/${id}`);
}
