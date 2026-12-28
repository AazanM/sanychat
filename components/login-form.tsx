'use client';

import { useState, type FormEvent } from 'react';

export function LoginForm() {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setPending(true);
    try {
      const password = new FormData(event.currentTarget).get('password');
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (response.ok) window.location.assign('/');
      else setError((await response.json()).error);
    } catch {
      setError('Could not sign in. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <label>
        Owner password
        <input
          name="password"
          autoComplete="current-password"
          type="password"
          required
          aria-invalid={!!error}
          aria-describedby={error ? 'login-error' : undefined}
          onChange={() => setError('')}
        />
      </label>
      {error && (
        <p id="login-error" role="alert" className="error">
          {error}
        </p>
      )}
      <button className="primary" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
