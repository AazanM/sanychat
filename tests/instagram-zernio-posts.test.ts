import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  decryptToken: vi.fn(),
}));
vi.mock('../lib/db', () => ({ query: mocks.query }));
vi.mock('../lib/instagram/crypto', () => ({ decryptToken: mocks.decryptToken }));

import { zernioRecentPosts } from '../lib/instagram/zernio';

const workspaceId = 'workspace';
const zernioAccount = { id: 'zernio', workspace_id: workspaceId, provider: 'zernio', zernio_account_id: 'remote-account' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.decryptToken.mockReturnValue('api-key');
});

afterEach(() => vi.unstubAllGlobals());

describe('Zernio recent post list', () => {
  it('maps the account posts payload and tolerates optional or missing fields', async () => {
    mocks.query.mockResolvedValue([{ workspace_id: workspaceId, api_key_ciphertext: 'cipher' }]);
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ posts: [
      {
        id: 'post-1',
        message: 'A caption',
        permalink: 'https://instagram.com/p/1',
        createdTime: '2026-11-20T10:00:00Z',
        picture: 'https://example.test/thumbnail.jpg',
        mediaType: 'video',
        likeCount: 12,
        commentCount: 0,
      },
      { id: 'post-2' }, { message: 'missing id' }, null,
    ] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await zernioRecentPosts(zernioAccount)).toEqual([
      {
        id: 'post-1',
        caption: 'A caption',
        permalink: 'https://instagram.com/p/1',
        timestamp: '2026-11-20T10:00:00Z',
        thumbnailUrl: 'https://example.test/thumbnail.jpg',
        mediaType: 'video',
        likeCount: 12,
        commentCount: 0,
      },
      { id: 'post-2' },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe('https://zernio.com/api/v1/accounts/remote-account/posts');
  });
});
