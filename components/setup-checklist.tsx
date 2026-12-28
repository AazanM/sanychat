'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

type Action =
  | { action: 'key'; key: string }
  | { action: 'account'; id: string }
  | { action: 'connect' | 'resume' | 'webhook' }
  | { action: 'sending'; on: boolean };

type Setup = {
  step: 'key' | 'pick' | 'connect' | 'local' | 'ready' | 'webhook' | 'retry';
  accounts?: { id: string; username: string }[];
  error?: string;
};

const titles = {
  key: 'Get your Zernio key',
  pick: 'Choose your Instagram account',
  connect: 'Connect Instagram',
  local: 'Instagram connected',
  ready: 'Try a test comment',
  webhook: 'Finish connecting Instagram',
  retry: 'Check your connection',
};

export function SetupChecklist({ sending }: { sending: boolean }) {
  const [data, setData] = useState<Setup | null>(null);
  const [pending, setPending] = useState(false);
  const [matched, setMatched] = useState(false);
  const [confirmSending, setConfirmSending] = useState(false);
  const [sendingState, setSendingState] = useState(sending);
  const started = useRef(false);

  async function run(action: Action) {
    setPending(true);
    try {
      const response = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
      });
      const result = await response.json();
      if (action.action === 'connect' && response.ok && result.authUrl) {
        const url = new URL(result.authUrl);
        if (url.protocol !== 'https:') throw new Error();
        window.location.assign(url.href);
        return;
      }
      if (response.status === 401) {
        window.location.replace('/login');
        return;
      }
      if (action.action === 'sending') {
        if (!response.ok) setData(current => current ? { ...current, error: result.error } : current);
        else {
          setSendingState(result.sending === true);
          setConfirmSending(false);
        }
      } else setData(result.step ? result : { step: 'retry', error: result.error });
    } catch {
      setData({ step: 'retry', error: 'Couldn’t reach setup.' });
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    // One check per visit, including the OAuth return. Ignore all callback parameters.
    if (started.current) return;
    started.current = true;
    void run({ action: 'resume' });
  }, []);

  useEffect(() => {
    if (data?.step !== 'ready' || matched) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function checkMatch() {
      try {
        const response = await fetch('/api/setup', { cache: 'no-store' });
        if (!response.ok) return;
        const { status } = await response.json();
        if (!active) return;
        if (status.matched) setMatched(true);
        else timer = setTimeout(checkMatch, 5000);
      } catch {
        // Logs remain available if this read-only status check fails.
      }
    }
    void checkMatch();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [data?.step, matched]);

  if (!data) return <p role="status">Checking your connection…</p>;
  const { step } = data;
  const done = step === 'ready' && matched;
  return (
    <div className="narrow">
      <ol className="steps" data-next="1" aria-live="polite" aria-busy={pending}>
        <li className="step">
          <span className="step-number" aria-hidden="true">
            {done ? '✓' : step === 'key' ? 1 : step === 'ready' ? 3 : 2}
          </span>
          <div className="step-content">
            <div className="step-heading">
              <h2>{done ? 'Test comment matched' : titles[step]}</h2>
              {step === 'ready' && <span className="status good">Instagram connected</span>}
            </div>
            {!pending && data.error && <p className="error" role="alert">{data.error}</p>}
            {pending ? <p role="status">Checking with Zernio…</p> : (
              <>
                {step === 'key' && (
                  <>
                    <ol>
                      <li>
                        <a href="https://zernio.com/dashboard/api-keys" target="_blank" rel="noopener noreferrer">
                          Open your Zernio API keys ↗
                        </a>{' '}(sign up free if you are new).
                      </li>
                      <li>Click <b>Create API key</b>. If it asks about access, choose full access.</li>
                      <li>Copy the key now. Zernio shows it only once.</li>
                      <li>Paste it here.</li>
                    </ol>
                    <form className="inline-form" onSubmit={event => {
                      event.preventDefault();
                      void run({ action: 'key', key: String(new FormData(event.currentTarget).get('key')) });
                    }}>
                      <label>
                        Zernio API key
                        <input name="key" type="password" required maxLength={500} autoComplete="off"
                          spellCheck={false} onPaste={event => {
                            const key = event.clipboardData.getData('text').trim();
                            if (!key) return;
                            event.preventDefault();
                            void run({ action: 'key', key });
                          }} />
                      </label>
                      <button className="primary">Continue</button>
                    </form>
                  </>
                )}
                {step === 'pick' && (
                  <div className="inline-form spaced">
                    {data.accounts?.map(account => (
                      <button key={account.id} onClick={() => void run({ action: 'account', id: account.id })}>
                        @{account.username}
                      </button>
                    ))}
                  </div>
                )}
                {step === 'connect' && (
                  <>
                    <p>Sign in with your Instagram Business or Creator account and approve access.</p>
                    <button className="primary" onClick={() => void run({ action: 'connect' })}>
                      Connect Instagram
                    </button>
                  </>
                )}
                {step === 'local' && (
                  <p>Comments cannot reach a computer. Use the Deploy button in README.md to finish setup.</p>
                )}
                {['webhook', 'retry', 'local'].includes(step) && (
                  <button className="primary" onClick={() => void run({ action: step === 'webhook' ? 'webhook' : 'resume' })}>
                    Try again
                  </button>
                )}
                {step === 'ready' && (
                  <>
                    {!done && (
                      <ul className="checklist">
                        <li><Link href="/new">Create a campaign</Link> with a keyword and turn it on.</li>
                        <li>Comment with that keyword from another Instagram account.</li>
                      </ul>
                    )}
                    <p>Check <Link href="/logs">Logs</Link> for the match. {sendingState ? 'Sending is on.' : 'Sending is off.'}</p>
                    {done && (
                      <section className="spaced">
                        <h2>Turn on sending</h2>
                        <p>Active campaigns will send real DMs and public replies.</p>
                        {confirmSending ? (
                          <div className="inline-form">
                            <button className="primary" disabled={pending} onClick={() => void run({ action: 'sending', on: true })}>Confirm: turn on sending</button>
                            <button disabled={pending} onClick={() => setConfirmSending(false)}>Cancel</button>
                          </div>
                        ) : (
                          <button className={sendingState ? '' : 'primary'} disabled={pending} onClick={() => sendingState
                            ? void run({ action: 'sending', on: false }) : setConfirmSending(true)}>
                            {sendingState ? 'Turn sending off' : 'Turn on sending'}
                          </button>
                        )}
                      </section>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </li>
      </ol>
      {!pending && step !== 'key' && step !== 'pick' && (
        <details className="spaced">
          <summary>Connection options</summary>
          <div className="inline-form spaced">
            <button onClick={() => setData({ step: 'key' })}>Replace key</button>
            {step === 'connect' && <button onClick={() => void run({ action: 'resume' })}>Check again</button>}
            {step === 'ready' && <button onClick={() => void run({ action: 'webhook' })}>Retry webhook</button>}
          </div>
        </details>
      )}
    </div>
  );
}
