import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyZernioSignature(raw: Uint8Array, signature: string | null, secret: string): boolean {
  if (!signature || !secret || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

type NormalizedEvent = { kind: string; accountId: string; event: Record<string, unknown> };

// accountId = Zernio account id; igUserId = our Instagram user id, used to drop our own comments/messages.
export function normalizeZernioWebhook(payload: any, accountId: string, igUserId?: string): NormalizedEvent[] {
  const self = (id: unknown) => String(id) === accountId || (igUserId != null && String(id) === igUserId);
  if (!payload || payload.account?.platform !== 'instagram' || payload.account?.id == null ||
      String(payload.account.id) !== accountId) return [];

  const events: NormalizedEvent[] = [];
  if (payload.event === 'comment.received' && payload.comment) {
    const comment = payload.comment;
    if (comment.id && comment.platformPostId && comment.author?.id && !self(comment.author.id)) {
      events.push({ kind: 'comment', accountId, event: {
        commentId: String(comment.id), mediaId: String(comment.platformPostId), originalMediaId: undefined,
        text: typeof comment.text === 'string' ? comment.text : '',
        commenterId: String(comment.author.id), username: comment.author.username,
      } });
    }
  } else if (payload.event === 'message.received' && payload.message?.direction === 'incoming' && !payload.message.is_echo) {
    const message = payload.message;
    const userId = message.sender?.id;
    if (userId && !self(userId)) {
      const payloadValue = payload.metadata?.postbackPayload ?? payload.metadata?.quickReplyPayload ??
        message.quickReply?.payload ?? message.quickReplyPayload;
      if (payloadValue) {
        events.push({ kind: 'postback', accountId, event: {
          userId: String(userId), payload: String(payloadValue), mid: message.platformMessageId || '',
        } });
      } else if (typeof message.text === 'string' && message.text) {
        events.push({ kind: 'message', accountId, event: {
          userId: String(userId), username: message.sender?.username, text: message.text, mid: message.platformMessageId || '',
        } });
      }
    }
  }
  return events;
}
