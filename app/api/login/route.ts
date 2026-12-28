import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { issueSession, secureCookie, SESSION_COOKIE, SESSION_SECONDS, validPassword } from '@/lib/auth';
import { validEnvironment } from '@/lib/config';
import { sessionSecret } from '@/lib/config';
import { clientIp, json, sameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/ratelimit';

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Request origin is invalid.' }, 403);
  if (!validEnvironment()) return json({ error: 'Finish setting the app environment first.' }, 503);
  try {
    const secret = sessionSecret();
    if (!secret) return json({ error: 'Sign-in is unavailable.' }, 503);
    const ip = createHmac('sha256', Buffer.from(secret, 'hex')).update(clientIp(request)).digest('hex');
    if (!await rateLimit(`login:${ip}`, 8, 900) || !await rateLimit('login:all', 60, 900)) {
      return json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' }, 429);
    }
    if (Number(request.headers.get('content-length')) > 4096) return json({ error: 'Password is too long.' }, 413);
    const body: unknown = await request.json().catch(() => null);
    const password = (body as { password?: unknown } | null)?.password;
    if (typeof password !== 'string' || !await validPassword(password)) {
      return json({ error: 'The password is incorrect.' }, 401);
    }
    const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set(SESSION_COOKIE, issueSession(), {
      httpOnly: true, secure: secureCookie(), sameSite: 'lax', path: '/', maxAge: SESSION_SECONDS,
    });
    return response;
  } catch {
    return json({ error: 'Sign-in is unavailable. Check the database status.' }, 503);
  }
}
