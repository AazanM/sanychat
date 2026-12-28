import { migrateDatabase } from '../lib/migrations';
import { closeDb, tx } from '../lib/db';
import type { Queryable } from '../lib/db';


const workspace = '00000000-0000-4000-8000-000000000001';
const account = 'demo-sanychat-account';

function assertLocalOnly() {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('Demo data can only be created on your local computer.');
  }
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (url && !/^(memory:\/\/|pglite:)/i.test(url)) {
    throw new Error('This demo seeder uses the app’s local PGlite database, not an external database URL. Unset DATABASE_URL and POSTGRES_URL.');
  }
  if (url && !/^(memory:\/\/|pglite:|file:|\.\/|\.\.\/|\/)/i.test(url)) {
    throw new Error('DATABASE_URL must be a local PGlite database. Remote database URLs are refused.');
  }
}

async function seed(db: Queryable) {
  await db.query('INSERT INTO workspaces(id) VALUES($1) ON CONFLICT DO NOTHING', [workspace]);
  await db.query(`INSERT INTO instagram_accounts(id,workspace_id,ig_user_id,username,zernio_account_id,name)
    VALUES($1,$2,'demo-sanychat-instagram-id','demo_sanychat_creator','demo-sanychat-zernio-account','Demo SanyChat Creator')
    ON CONFLICT(id) DO UPDATE SET username=excluded.username,name=excluded.name`, [account, workspace]);

  const campaigns = [
    { id: 'demo-sanychat-campaign-1', name: 'Demo · Free guide', scope: 'account', keywords: ['GUIDE'], any: false, replies: [], opening: null, openButton: null, gate: false,
      message: 'Hey {username}, here is the guide you asked for.', link: 'Open the guide', wait: 0, followUp: null },
    { id: 'demo-sanychat-campaign-2', name: 'Demo · Launch checklist', scope: 'account', keywords: ['CHECKLIST', 'LAUNCH'], any: false, replies: ['Sent! Check your DMs.', 'On its way, {username}.'],
      opening: 'Want the launch checklist?', openButton: 'Yes, send it', gate: false, message: 'Here it is. Start with step one today.', link: 'Get the checklist', wait: 0, followUp: null },
    { id: 'demo-sanychat-campaign-3', name: 'Demo · Followers get it first', scope: 'next-reel', keywords: ['START'], any: false, replies: ['Just sent it over.'],
      opening: 'Ready for the template?', openButton: 'Send it', gate: true, message: 'Thanks for following, {username}. Here is the template.', link: 'Open template', wait: 1440, followUp: 'Did the template open for you?' },
    { id: 'demo-sanychat-campaign-4', name: 'Demo · Answer every comment', scope: 'account', keywords: [], any: true, replies: [],
      opening: 'Thanks for the comment! Want the link?', openButton: 'Yes please', gate: false, message: 'Here you go.', link: 'See the post', wait: 60, followUp: 'Any questions? Just reply here.' },
    { id: 'demo-sanychat-campaign-5', name: 'Demo · Weekly tips', scope: 'account', keywords: ['TIPS'], any: false, replies: ['Tips are in your DMs.'], opening: null, openButton: null, gate: false,
      message: 'Three tips for this week are inside.', link: 'Read the tips', wait: 30, followUp: 'Which tip will you try first?' },
  ];
  for (const c of campaigns) {
    await db.query(`INSERT INTO instagram_campaigns(
      id,workspace_id,account_id,name,goal,scope,keywords,match_mode,any_comment,
      public_reply_enabled,public_reply_variants,opening_dm_enabled,opening_dm_text,opening_dm_button,
      follow_gate,follow_prompt_text,follow_prompt_button,follow_recheck_delays,dm_message,
      follow_up_enabled,follow_up_delay_minutes,follow_up_text,active
    ) VALUES($1,$2,$3,$4,'Demo campaign',$5,$6,'whole-word',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,false)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,scope=excluded.scope,keywords=excluded.keywords,any_comment=excluded.any_comment,
      public_reply_enabled=excluded.public_reply_enabled,public_reply_variants=excluded.public_reply_variants,
      opening_dm_enabled=excluded.opening_dm_enabled,opening_dm_text=excluded.opening_dm_text,opening_dm_button=excluded.opening_dm_button,
      follow_gate=excluded.follow_gate,follow_prompt_text=excluded.follow_prompt_text,follow_prompt_button=excluded.follow_prompt_button,
      follow_recheck_delays=excluded.follow_recheck_delays,dm_message=excluded.dm_message,follow_up_enabled=excluded.follow_up_enabled,
      follow_up_delay_minutes=excluded.follow_up_delay_minutes,follow_up_text=excluded.follow_up_text,updated_at=now()`, [
      c.id, workspace, account, c.name, c.scope, c.keywords, c.any, c.replies.length > 0, c.replies,
      c.opening !== null, c.opening, c.openButton, c.gate,
      c.gate ? 'This one is for followers. Follow, then tap below.' : null, c.gate ? "I'm following" : null,
      c.gate ? [5, 30] : [], c.message, c.followUp !== null, c.wait, c.followUp,
    ]);
    await db.query('DELETE FROM instagram_tracked_links WHERE campaign_id=$1', [c.id]);
    await db.query(`INSERT INTO instagram_tracked_links(workspace_id,campaign_id,slug,label,destination_url,position)
      VALUES($1,$2,$3,$4,'https://example.com/demo',0)`, [workspace, c.id, c.id, c.link]);
  }

  const rows = [
    ['demo-sanychat-log-1', campaigns[0].id, 'demo-comment-1', 'demo_alex', 'GUIDE', 'pending'],
    ['demo-sanychat-log-2', campaigns[1].id, 'demo-comment-2', 'demo_sam', 'CHECKLIST', 'sent'],
    ['demo-sanychat-log-3', campaigns[2].id, 'demo-comment-3', 'demo_jules', 'START', 'queued'],
  ];
  for (const [id, campaign, comment, user, keyword, status] of rows) {
    await db.query(`INSERT INTO instagram_dm_logs(id,workspace_id,campaign_id,account_id,comment_id,recipient_id,recipient_name,comment_text,matched_keyword,status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET status=excluded.status`,
    [id, workspace, campaign, account, comment, `demo-user-${user}`, user, `Demo comment for ${keyword}`, keyword, status]);
  }
  await db.query(`INSERT INTO instagram_inbox(workspace_id,account_id,message_id,sender_id,username,message)
    VALUES($1,$2,'demo-sanychat-inbox-1','demo-inbox-sender','demo_inbox_user','Demo inbox message')
    ON CONFLICT(account_id,message_id) DO UPDATE SET message=excluded.message`, [workspace, account]);
  await db.query(`INSERT INTO instagram_operational_events(id,workspace_id,kind,details)
    VALUES('demo-sanychat-event-1',$1,'demo_seed','Demo operational event')
    ON CONFLICT(id) DO UPDATE SET details=excluded.details`, [workspace]);
  await db.query(`INSERT INTO instagram_webhook_events(id,workspace_id,object,payload,signature_valid,status)
    VALUES('demo-sanychat-webhook-1',$1,'demo.comment.received','{"demo":true}'::jsonb,true,'demo')
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,status=excluded.status`, [workspace]);
}

assertLocalOnly();
process.env.SANYCHAT_SEED_DEMO = '1';
await migrateDatabase(tx);
await tx(seed);
await closeDb();
console.log('Seeded SanyChat demo account, five demo campaigns, and demo activity.');
