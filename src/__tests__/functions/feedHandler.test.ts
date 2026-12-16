// @vitest-environment node
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Context } from '@netlify/functions';
import handler, { config } from '../../../netlify/functions/feed.mjs';

const ORIGIN = 'https://tools.example';
const URLS = 'https://example.com/,https://www.example.org/a?b=1&c=2';
const FEED_URL = `${ORIGIN}/api/feed?urls=${encodeURIComponent(URLS)}`;
const context = {} as Context;

function feed(query: string, method = 'GET'): Promise<Response> {
  return handler(new Request(`${ORIGIN}/api/feed${query}`, { method }), context);
}

beforeEach(() => {
  // A fixed clock makes the timestamps and entry ids, and so the whole body, repeatable
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T09:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('/api/feed', () => {
  test('is served at /api/feed', () => {
    expect(config).toEqual({ path: '/api/feed' });
  });

  test('a GET with valid urls answers 200 with the Atom feed, noindex and the hub links', async () => {
    const response = await feed(`?urls=${encodeURIComponent(URLS)}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Content-Type')).toBe('application/atom+xml; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-cache, no-store, must-revalidate');
    expect(response.headers.get('Link')).toBe(`<https://pubsubhubbub.appspot.com/>; rel="hub", <${FEED_URL}>; rel="self"`);
  });

  test('the feed body is the same as in 1.5.0', async () => {
    const response = await feed(`?urls=${encodeURIComponent(URLS)}`);

    expect(await response.text()).toMatchInlineSnapshot(`
      "<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>OnwardSEO URL Submissions</title>
        <subtitle>URLs submitted for search engine indexing</subtitle>
        <link href="https://tools.example/api/feed?urls=https%3A%2F%2Fexample.com%2F%2Chttps%3A%2F%2Fwww.example.org%2Fa%3Fb%3D1%26c%3D2" rel="self" type="application/atom+xml"/>
        <link href="https://pubsubhubbub.appspot.com/" rel="hub"/>
        <updated>2026-12-16T09:00:00.000Z</updated>
        <id>urn:uuid:onwardseo-pinger-feed</id>
        <author>
          <name>OnwardSEO Pinger</name>
          <uri>https://onwardseo.com/</uri>
        </author>
        <generator uri="https://onwardseo.com/" version="2.0">OnwardSEO Pinger</generator>

        <entry>
          <title>URL Submission: example.com</title>
          <link href="https://example.com/" rel="alternate" type="text/html"/>
          <id>urn:uuid:onwardseo-727c457e</id>
          <updated>2026-12-16T09:00:00.000Z</updated>
          <summary>URL submitted for indexing: https://example.com/</summary>
          <author>
            <name>OnwardSEO Pinger</name>
          </author>
        </entry>

        <entry>
          <title>URL Submission: www.example.org</title>
          <link href="https://www.example.org/a?b=1&amp;c=2" rel="alternate" type="text/html"/>
          <id>urn:uuid:onwardseo-72f32976</id>
          <updated>2026-12-16T09:00:00.000Z</updated>
          <summary>URL submitted for indexing: https://www.example.org/a?b=1&amp;c=2</summary>
          <author>
            <name>OnwardSEO Pinger</name>
          </author>
        </entry>
      </feed>"
    `);
  });

  test('a GET without urls answers 400 with noindex', async () => {
    const response = await feed('');

    expect(response.status).toBe(400);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(await response.json()).toEqual({ error: 'Missing required parameter: urls' });
  });

  test('a POST answers 405 with noindex', async () => {
    const response = await feed(`?urls=${encodeURIComponent(URLS)}`, 'POST');

    expect(response.status).toBe(405);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(await response.json()).toEqual({ error: 'Method not allowed' });
  });

  test('an unexpected failure answers 500 with noindex and no details', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = {
      method: 'GET',
      get url(): string {
        throw new Error('boom');
      }
    } as unknown as Request;

    const response = await handler(broken, context);

    expect(response.status).toBe(500);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(await response.json()).toEqual({ error: 'Failed to generate feed' });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
