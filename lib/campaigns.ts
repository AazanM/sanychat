import { WORKSPACE_ID } from './config';
import { query } from './db';
import { isRowId } from './instagram/ids';

export type Account = { id: string; username: string };
export type Campaign = {
  id: string; name: string; account_id: string; username: string; active: boolean;
  scope: 'account' | 'post' | 'next-reel'; media_id: string | null; post_url: string | null;
  any_comment: boolean; keywords: string[]; match_mode: 'whole-word' | 'substring'; dm_keyword_trigger: boolean;
  public_reply_enabled: boolean; public_reply_variants: string[];
  opening_dm_enabled: boolean; opening_dm_text: string | null; opening_dm_button: string | null;
  follow_gate: boolean; follow_prompt_text: string | null; follow_prompt_button: string | null;
  follow_recheck_delays: number[]; dm_message: string | null; link_button_label: string | null;
  follow_up_enabled: boolean; follow_up_delay_minutes: number; follow_up_text: string | null;
};

export type CampaignLink = { label: string; destination_url: string };

export function accounts() {
  return query<Account>('SELECT id,username FROM instagram_accounts WHERE workspace_id=$1 ORDER BY username', [WORKSPACE_ID]);
}

const withAccount = 'SELECT c.*,a.username FROM instagram_campaigns c JOIN instagram_accounts a ON a.id=c.account_id AND a.workspace_id=c.workspace_id WHERE c.workspace_id=$1';

export function listCampaigns() {
  return query<Campaign>(`${withAccount} ORDER BY c.created_at DESC`, [WORKSPACE_ID]);
}

export async function getCampaign(id: string) {
  if (!isRowId(id)) return;
  const [campaign] = await query<Campaign>(`${withAccount} AND c.id=$2`, [WORKSPACE_ID, id]);
  return campaign;
}

export function campaignLinks(id: string) {
  return query<CampaignLink>(`SELECT l.label,l.destination_url FROM instagram_tracked_links l
    WHERE l.workspace_id=$1 AND l.campaign_id=$2 AND l.position>=0 ORDER BY l.position`, [WORKSPACE_ID, id]);
}

export const scopeLabel = { account: 'All posts', post: 'One post or reel', 'next-reel': 'Next reel' };
