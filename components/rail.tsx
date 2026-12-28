'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Brand } from './brand';

const items = [
  [
    '/',
    'Campaigns',
    'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM21 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM9 6h8a3 3 0 1 1 0 6H7a3 3 0 1 0 0 6h8',
  ],
  ['/inbox', 'Inbox', 'M3 13 5 6q.5-2 3-2h8q2.5 0 3 2l2 7v4q0 3-3 3H6q-3 0-3-3ZM3 13h5q4 6 8 0h5'],
  ['/logs', 'Logs', 'M3 12a9 9 0 1 0 2-6L3 8m0-5v5h5m4 0v5l4 2'],
  [
    '/setup',
    'Setup',
    'M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  ],
];
export function Rail({ sending, locked }: { sending: boolean; locked: boolean }) {
  const path = usePathname();
  useEffect(() => {
    try {
      const stored = localStorage.getItem('sanychat.theme');
      if (stored === 'light' || stored === 'dark') document.documentElement.dataset.theme = stored;
    } catch {}
  }, []);
  function toggleTheme() {
    const root = document.documentElement;
    const dark = root.dataset.theme
      ? root.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try {
      localStorage.setItem('sanychat.theme', root.dataset.theme);
    } catch {}
  }
  return (
    <header className="rail">
      <Link href="/" className="home">
        <Brand compact />
      </Link>
      <div className="dock">
        <nav aria-label="Workspace">
          {items.map(([url, label, d]) => (
            <Link
              key={url}
              aria-label={label}
              data-tip={label}
              href={url}
              aria-current={
                (url === '/' ? !items.slice(1).some(([href]) => path === href) : path === url)
                  ? 'page'
                  : undefined
              }
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                strokeLinecap="round"
                aria-hidden
              >
                <path d={d} />
              </svg>
            </Link>
          ))}
        </nav>
        <button
          type="button"
          className="theme-switch"
          data-tip="Switch theme"
          aria-label="Switch light and dark mode"
          onClick={toggleTheme}
        >
          <svg
            aria-hidden
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path className="moon" strokeLinejoin="round" d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z" />
            <path
              className="sun"
              strokeLinecap="round"
              d="M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"
            />
          </svg>
        </button>

        {locked && (
          <form action="/api/logout" method="post">
            <button aria-label="Sign out" data-tip="Sign out">
              <svg
                width="21"
                height="21"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M10 4H6q-3 0-3 3v10q0 3 3 3h4M10 12h11m-4-4 4 4-4 4" />
              </svg>
            </button>
          </form>
        )}
      </div>
      <span className={sending ? 'status good' : 'status'}>Sending {sending ? 'on' : 'off'}</span>
    </header>
  );
}
