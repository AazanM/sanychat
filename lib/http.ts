import { appOrigin } from './config';

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function sameOrigin(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = request.headers.get('origin');
  return !origin || origin === (appOrigin() || new URL(request.url).origin);
}

export function clientIp(request: Request) {
  const header = process.env.VERCEL ? 'x-vercel-forwarded-for' : 'x-forwarded-for';
  return request.headers.get(header)?.split(',')[0].trim().slice(0, 64) || 'local';
}

