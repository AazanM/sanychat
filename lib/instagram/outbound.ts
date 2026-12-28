import {
  zernioFollowStatus, zernioPrivateReply, zernioPublicReply, zernioRecentComments, zernioSendMessage,
  type RecentComment, type ZernioMessage,
} from './zernio';
import { sendsEnabled } from '../config';

type OutboundButton =
  | { type: 'web_url'; title: string; url: string }
  | { type: 'postback'; title: string; payload: string };

type OutboundMessage = {
  text?: string;
  attachment?: { payload: { text: string; buttons: OutboundButton[] } };
  quick_replies?: { content_type: 'text'; title: string; payload: string }[];
};

function toZernioMessage(message: OutboundMessage): ZernioMessage {
  if (message.attachment) {
    const { text, buttons } = message.attachment.payload;
    return {
      text, buttons: buttons.map(button => button.type === 'web_url' ? { ...button, type: 'url' } : button),
    };
  }
  if (message.quick_replies?.length) {
    return {
      text: message.text ?? '',
      buttons: message.quick_replies.map(({ title, payload }) => ({ type: 'postback', title, payload })),
    };
  }
  return message.text ?? '';
}

export async function sendOutbound(account: any, kind: 'private_reply' | 'message' | 'public_reply', payload: Record<string, unknown>) {
  if (!await sendsEnabled()) return { status: 'skipped_disabled' };
  const { commentId, mediaId, ...body } = payload;

  const postId = String(mediaId ?? '');
  if (kind === 'public_reply') {
    return zernioPublicReply(account, {
      mediaId: postId, commentId: String(commentId ?? ''), text: String(body.message ?? ''),
    });
  }
  const recipient = body.recipient as { id: string; comment_id: string };
  const message = toZernioMessage(body.message as OutboundMessage);
  return kind === 'private_reply'
    ? zernioPrivateReply(account, { mediaId: postId, commentId: recipient.comment_id, message })
    : zernioSendMessage(account, recipient.id, message);
}

export const followStatus = zernioFollowStatus;

type CommentMedia = {
  mediaId: string;
  permalink?: string;
  mediaType?: string;
  comments: RecentComment['comment'][];
};

export async function recentComments(account: any): Promise<CommentMedia[]> {
  const media = new Map<string, CommentMedia>();
  for (const { mediaId, permalink, mediaType, comment } of await zernioRecentComments(account)) {
    let post = media.get(mediaId);
    if (!post) {
      post = { mediaId, permalink, mediaType, comments: [] };
      media.set(mediaId, post);
    }
    post.comments.push(comment);
  }
  return [...media.values()];
}
