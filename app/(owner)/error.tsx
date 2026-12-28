'use client';

import Link from 'next/link';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <section className="panel stack narrow">
    <h1>Could not load this page</h1>
    <p>Check your database connection and whether migrations ran.</p>
    <div className="actions"><button onClick={reset}>Try again</button><Link className="button" href="/setup">Open setup</Link></div>
  </section>;
}
