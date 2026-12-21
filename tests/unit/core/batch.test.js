import { describe, it, expect, vi } from 'vitest';
import axios from '../../../index.js';

const response = (config) => ({ config, data: config.url, status: 200, headers: {} });

describe('core::batch', () => {
  it('preserves input order, refills a free slot and isolates failures', async () => {
    const started = [];
    let release;
    const hold = new Promise((resolve) => {
      release = resolve;
    });
    const failure = new Error('offline');
    const client = axios.create({
      async adapter(config) {
        started.push(config.url);
        if (config.url === '/slow') await hold;
        if (config.url === '/bad') throw failure;
        return response(config);
      },
    });
    const items = ['/slow', '/bad', Object.freeze({ url: '/fast' })];
    const pending = client.batch(items, { concurrency: 2 });
    expect(started).toEqual(['/slow', '/bad']);
    items.pop();
    await vi.waitFor(() => expect(started).toEqual(['/slow', '/bad', '/fast']));
    release();
    expect(await pending).toMatchObject([
      { status: 'fulfilled', value: { data: '/slow' } },
      { status: 'rejected', reason: failure },
      { status: 'fulfilled', value: { data: '/fast' } },
    ]);
  });

  it('defaults to four workers and accepts an empty queue', async () => {
    const adapter = vi.fn(async (config) => response(config));
    const pending = axios.create({ adapter }).batch(Array(9).fill('/'));
    expect(adapter).toHaveBeenCalledTimes(4);
    expect(await pending).toHaveLength(9);
    expect(await axios.batch([])).toEqual([]);
  });

  it('uses instance defaults and both interceptor chains', async () => {
    const client = axios.create({
      baseURL: 'https://example.test',
      adapter: async (c) => response(c),
    });
    client.interceptors.request.use((c) => ({ ...c, url: c.baseURL + c.url }));
    client.interceptors.response.use((r) => ({ ...r, data: r.data.toUpperCase() }));
    const [result] = await client.batch([Object.freeze({ url: '/one', method: 'post' })], {
      signal: new AbortController().signal,
    });
    expect(result.value).toMatchObject({
      data: 'HTTPS://EXAMPLE.TEST/ONE',
      config: { method: 'post' },
    });
  });

  it.each([0, -1, 1.5, Infinity, NaN, null, '2'])('rejects concurrency %j', async (concurrency) => {
    await expect(axios.batch([], { concurrency })).rejects.toMatchObject({
      code: 'ERR_BAD_OPTION_VALUE',
    });
  });

  it('validates the entire list before dispatch', async () => {
    const adapter = vi.fn();
    const client = axios.create({ adapter });
    for (const items of [null, {}, ['/ok', null], ['/ok', 1], Array(2)]) {
      await expect(client.batch(items)).rejects.toMatchObject({ code: 'ERR_BAD_OPTION_VALUE' });
    }
    await expect(client.batch(['/'], { signal: {} })).rejects.toBeInstanceOf(axios.AxiosError);
    expect(adapter).not.toHaveBeenCalled();
  });

  it('keeps completed results and cancels both active and waiting requests', async () => {
    const controller = new AbortController();
    const adapter = vi.fn(async (config) => {
      if (config.url === '/active') {
        controller.abort();
        expect(config.signal.aborted).toBe(true);
      }
      return response(config);
    });
    const client = axios.create({ adapter });
    const options = { concurrency: 1, signal: controller.signal };
    const results = await client.batch(['/done', '/active', '/waiting'], options);
    expect(results[0].value.data).toBe('/done');
    const [preAborted] = await client.batch(['/never'], options);
    for (const result of [results[1], results[2], preAborted]) {
      expect(result.status).toBe('rejected');
      expect(axios.isCancel(result.reason)).toBe(true);
    }
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it('combines batch and individual signals without canceling other items', async () => {
    const group = new AbortController();
    const local = new AbortController();
    const remove = vi.spyOn(group.signal, 'removeEventListener');
    const client = axios.create({
      async adapter(config) {
        if (config.url === '/local') local.abort();
        return response(config);
      },
    });
    const config = Object.freeze({ url: '/local', signal: local.signal });
    const results = await client.batch([config, '/ok'], { signal: group.signal });
    expect(axios.isCancel(results[0].reason)).toBe(true);
    expect(results[1].value.data).toBe('/ok');
    expect(remove).toHaveBeenCalled();
    expect(config.signal).toBe(local.signal);
  });

  it('respects a default signal and lets a per-request signal override it', async () => {
    const defaults = new AbortController();
    defaults.abort();
    const adapter = vi.fn(async (config) => response(config));
    const client = axios.create({ adapter, signal: defaults.signal });
    const results = await client.batch(
      ['/blocked', { url: '/ok', signal: new AbortController().signal }],
      {
        signal: new AbortController().signal,
      }
    );
    expect(axios.isCancel(results[0].reason)).toBe(true);
    expect(results[1].value.data).toBe('/ok');
    expect(adapter).toHaveBeenCalledTimes(1);
  });
});
