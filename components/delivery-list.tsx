export type Delivery = {
  id: string; campaign_name?: string; recipient_name: string | null; comment_text: string;
  status: string; error: string | null; created_at: Date; public_reply_sent_at: Date | null;
  public_reply_delivery_unconfirmed: boolean;
};

const labels: Record<string, string> = {
  pending: 'Pending', sent: 'DM sent', unconfirmed: 'Delivery unconfirmed', failed: 'Failed',
  skipped_disabled: 'Sending off', skipped_dedup: 'Already answered', skipped_no_message: 'No message',
};

export function DeliveryList({ deliveries }: { deliveries: Delivery[] }) {
  return deliveries.length ? <ul className="list">
    {deliveries.map(item => <li className="list-row" key={item.id}>
      <div className="list-copy">
        <h3>{item.recipient_name ? `@${item.recipient_name}` : 'Instagram user'}{item.campaign_name ? ` / ${item.campaign_name}` : ''}</h3>
        <p>{item.comment_text}</p>
        {item.error && <p>{item.error}</p>}
        <div className="log-meta spaced"><span className={item.status === 'sent' ? 'status good' : 'status'}>{labels[item.status] ?? item.status}</span>
          {item.public_reply_delivery_unconfirmed ? <span className="status">Public reply unconfirmed</span> :
            item.public_reply_sent_at && <span className="status good">Public reply sent</span>}
          <time dateTime={new Date(item.created_at).toISOString()} className="log-time">{new Date(item.created_at).toLocaleString('en', { timeZone: 'UTC' })} UTC</time>
        </div>
      </div>
    </li>)}
  </ul> : <p>No matching comments yet.</p>;
}
