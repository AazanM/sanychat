import { clientIp } from '@/lib/http';
import { click } from '@/lib/instagram/links';

export async function GET(request: Request, { params }: { params: Promise<{slug: string}> }) {
  const { slug } = await params;
  if (!/^[A-Za-z0-9_-]{8}$/.test(slug)) return new Response('Link not found', { status: 404 });
  const destination = await click(slug, clientIp(request), request.headers.get('user-agent') || '',
    request.headers.get('referer') || '', new URL(request.url).searchParams.get('r'));
  if (!destination) return new Response('Link not found', { status: 404 });
  return new Response(null, { status: 302, headers: { Location: destination, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
