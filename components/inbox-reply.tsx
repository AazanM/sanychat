'use client';

import { MessageField } from './message-field';
import { useState, type FormEvent } from 'react';

export function InboxReply({ accountId, recipientId }: { accountId: string; recipientId: string }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setStatus('');
    try {
      const response = await fetch('/api/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, recipientId, text: new FormData(form).get('text') }),
      });
      if (response.ok) {
        form.reset();
        setText('');
        setStatus('Reply sent.');
      } else setStatus((await response.json()).error);
    } catch {
      setStatus('Could not confirm the reply. Check Instagram before trying again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <details>
      <summary>Reply</summary>
      <form onSubmit={send} className="stack">
        <MessageField
          label="Message"
          name="text"
          rows={2}
          maxLength={640}
          required
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <div>
          <button className="primary" disabled={pending}>
            {pending ? 'Sending…' : 'Send reply'}
          </button>
        </div>
        {status && (
          <p role="status" className={status === 'Reply sent.' ? 'notice' : 'error'}>
            {status}
          </p>
        )}
      </form>
    </details>
  );
}
