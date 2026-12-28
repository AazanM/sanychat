import { redirect } from 'next/navigation';
import { Brand } from '@/components/brand';
import { LoginForm } from '@/components/login-form';
import { signedIn } from '@/lib/auth';
import { passwordConfigured, validEnvironment } from '@/lib/config';

export const metadata = { title: 'Sign in' };

export default async function Login() {
  if (await signedIn()) redirect('/');
  return (
    <main className="login-shell">
      <Brand />
      <section className="login-card">
        <h1>Sign in</h1>
        <p>Enter the owner password to open your Instagram workspace.</p>
        {validEnvironment() ? (
          <LoginForm />
        ) : (
          <p className="notice">
            {passwordConfigured()
              ? 'Finish setting the app environment in Vercel, then redeploy.'
              : 'Set SANYCHAT_PASSWORD in Vercel to at least 10 characters, then redeploy.'}
          </p>
        )}
      </section>
    </main>
  );
}
