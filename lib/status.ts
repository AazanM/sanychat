import { appOrigin, WORKSPACE_ID } from './config';
import { query } from './db';

export async function connectionStatus() {
  const [status] = await query<{
    zernio: boolean; instagram: boolean; webhook: boolean; received: boolean; matched: boolean;
  }>(`SELECT
    EXISTS(SELECT 1 FROM instagram_zernio_connections WHERE workspace_id=$1) AS zernio,
    EXISTS(SELECT 1 FROM instagram_accounts WHERE workspace_id=$1 AND zernio_connection_id IS NOT NULL) AS instagram,
    EXISTS(SELECT 1 FROM instagram_zernio_connections WHERE workspace_id=$1
      AND webhook_id IS NOT NULL AND webhook_origin=$2 AND webhook_secret_ciphertext IS NOT NULL) AS webhook,
    EXISTS(SELECT 1 FROM instagram_webhook_events WHERE workspace_id=$1 AND object='comment.received') AS received,
    EXISTS(SELECT 1 FROM instagram_dm_logs WHERE workspace_id=$1) AS matched`, [WORKSPACE_ID, appOrigin()]);
  return status;
}
