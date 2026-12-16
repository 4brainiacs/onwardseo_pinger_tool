// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { Context } from '@netlify/functions';
import { XMLRPC_SERVICES } from '../../../netlify/functions/lib/types';

const mocks = vi.hoisted(() => ({
  notifyGoogleHub: vi.fn(),
  sendXmlRpcPing: vi.fn()
}));

// No request leaves the test: Google's hub and the XML-RPC services are replaced
vi.mock('../../../netlify/functions/lib/websub', () => ({ notifyGoogleHub: mocks.notifyGoogleHub }));
vi.mock('../../../netlify/functions/lib/xmlrpc', () => ({ sendXmlRpcPing: mocks.sendXmlRpcPing }));

import handler, { config } from '../../../netlify/functions/ping.mjs';

const ENDPOINT = 'https://tools.example/api/ping';
const context = {} as Context;

function post(body: string, headers: Record<string, string> = {}): Promise<Response> {
  return handler(new Request(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body
  }), context);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notifyGoogleHub.mockResolvedValue({
    success: true, statusCode: 204, message: 'Hub notified successfully',
    hubUrl: 'https://pubsubhubbub.appspot.com/', responseTime: 1
  });
  mocks.sendXmlRpcPing.mockResolvedValue({
    success: true, flerror: false, message: 'Thanks for the ping',
    endpoint: 'http://rpc.example/RPC2', responseTime: 1
  });
});

describe('/api/ping', () => {
  test('is served at /api/ping', () => {
    expect(config).toEqual({ path: '/api/ping' });
  });

  test('every answer carries X-Robots-Tag noindex next to the unchanged CORS headers', async () => {
    const answers = [
      await handler(new Request(ENDPOINT, { method: 'OPTIONS' }), context),
      await handler(new Request(ENDPOINT, { method: 'GET' }), context),
      await post(JSON.stringify({ urls: ['https://example.com'] }), { 'Content-Length': String(50 * 1024 + 1) }),
      await post('{not json'),
      await post(JSON.stringify({ urls: [] })),
      await post(JSON.stringify({ urls: ['https://example.com/'] }))
    ];

    expect(answers.map(response => response.status)).toEqual([204, 405, 413, 400, 400, 200]);
    for (const response of answers) {
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://tools.onwardseo.com');
      expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
      expect(response.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
    }
  });

  test('an unexpected failure answers 500 with noindex and no details', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = {
      method: 'POST',
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => ({ urls: ['https://example.com/'] }),
      get url(): string {
        throw new Error('boom');
      }
    } as unknown as Request;

    const response = await handler(broken, context);

    expect(response.status).toBe(500);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://tools.onwardseo.com');
    expect((await response.json()).error).toBe('An error occurred while processing your request');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(mocks.notifyGoogleHub).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  test('the feed URL goes to Google\'s hub as before; the XML-RPC services get the page address', async () => {
    const urls = ['https://example.com/', 'https://www.example.org/a?b=1&c=2'];
    const feedUrl = `https://tools.example/api/feed?urls=${encodeURIComponent(urls.join(','))}`;

    const response = await post(JSON.stringify({ urls }));

    expect(response.status).toBe(200);
    expect((await response.json()).feedUrl).toBe(feedUrl);
    expect(mocks.notifyGoogleHub.mock.calls).toEqual([[feedUrl], [feedUrl]]);
    expect(mocks.sendXmlRpcPing).toHaveBeenCalledTimes(urls.length * XMLRPC_SERVICES.length);
    for (const [, , pingedUrl] of mocks.sendXmlRpcPing.mock.calls) {
      expect(urls).toContain(pingedUrl);
    }
  });
});
