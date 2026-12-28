import { DeliveryList, type Delivery } from '@/components/delivery-list';
import { WORKSPACE_ID } from '@/lib/config';
import { query } from '@/lib/db';

export const metadata = { title: 'Logs' };

export default async function Logs() {
  const [deliveries, events] = await Promise.all([
    query<Delivery>(`SELECT l.*,c.name AS campaign_name FROM instagram_dm_logs l
      JOIN instagram_campaigns c ON c.id=l.campaign_id WHERE l.workspace_id=$1 ORDER BY l.created_at DESC LIMIT 100`, [WORKSPACE_ID]),
    query<{ id: string; created_at: Date; kind: string; details: string }>(
      'SELECT id,created_at,kind,details FROM instagram_operational_events WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 25', [WORKSPACE_ID]),
  ]);
  return <>
    <div className="page-head"><div><h1>Logs</h1><p>See matched comments, delivery results, and processing errors.</p></div></div>
    <section className="panel stack"><h2>Message activity</h2><DeliveryList deliveries={deliveries} /></section>
    {!!events.length && <section className="panel stack spaced"><h2>Processing errors</h2>
      <ul className="list">{events.map(event => <li className="list-row" key={event.id}>
        <div className="list-copy"><h3>{event.kind === 'delivery_unconfirmed' ? 'Delivery unconfirmed' : 'Job stopped retrying'}</h3><p>{event.details}</p>
          <time className="log-time" dateTime={new Date(event.created_at).toISOString()}>{new Date(event.created_at).toUTCString()}</time></div>
      </li>)}</ul>
    </section>}
  </>;
}
