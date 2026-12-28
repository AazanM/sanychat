import { NextResponse } from 'next/server';
import { secureCookie, SESSION_COOKIE } from '@/lib/auth';
import { appOrigin } from '@/lib/config';
import { json, sameOrigin } from '@/lib/http';

export function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Request origin is invalid.' }, 403);
  const response = NextResponse.redirect(new URL('/login', appOrigin() ?? request.url), 303);
  response.cookies.set(SESSION_COOKIE, '', { path: '/', httpOnly: true, sameSite: 'lax', secure: secureCookie(), maxAge: 0 });
  return response;
}
