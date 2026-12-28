import Link from 'next/link';
import { InboxReply } from '@/components/inbox-reply';
import { sendsEnabled, WORKSPACE_ID } from '@/lib/config';
import { query } from '@/lib/db';

export const metadata = { title: 'Inbox' };

export default async function Inbox() {
  const messages = await query<{
    message_id: string; account_id: string; sender_id: string; username: string | null;
    message: string; created_at: Date; account_username: string;
  }>(`SELECT i.*,a.username AS account_username FROM instagram_inbox i
    JOIN instagram_accounts a ON a.id=i.account_id WHERE i.workspace_id=$1 ORDER BY i.created_at DESC LIMIT 100`, [WORKSPACE_ID]);
  const sending = await sendsEnabled();
  return <>
    <div className="page-head"><div><h1>Inbox</h1><p>New Instagram messages received since setup.</p></div></div>
    <section className="panel narrow">
      {messages.length ? <ul className="list">{messages.map(message => <li className="list-row" key={`${message.account_id}:${message.message_id}`}>
        <div className="list-copy stack">
          <div><h2>{message.username ? `@${message.username}` : 'Instagram user'}</h2>
            <p>To @{message.account_username}</p></div>
          <p>{message.message}</p>
          <time className="log-time" dateTime={new Date(message.created_at).toISOString()}>{new Date(message.created_at).toUTCString()}</time>
          {sending && <InboxReply accountId={message.account_id} recipientId={message.sender_id} />}
        </div>
      </li>)}</ul> : <p>No messages received. Check your webhook in <Link href="/setup">Setup</Link>.</p>}
    </section>
  </>;
}
