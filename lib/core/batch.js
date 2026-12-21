'use strict';

import utils from '../utils.js';
import AxiosError from './AxiosError.js';
import CanceledError from '../cancel/CanceledError.js';
import mergeConfig from './mergeConfig.js';
import composeSignals from '../helpers/composeSignals.js';

const own = (obj, key) => (utils.hasOwnProp(obj, key) ? obj[key] : undefined);

function invalid(message) {
  throw new AxiosError(message, AxiosError.ERR_BAD_OPTION_VALUE);
}

async function dispatch(client, item, signal) {
  if (!signal) {
    return client.request(item);
  }
  if (signal.aborted) {
    throw new CanceledError('Batch canceled');
  }

  const config = utils.isString(item) ? { url: item } : mergeConfig({}, item);
  const requestSignal = own(config, 'signal');
  const local = requestSignal === undefined ? own(client.defaults, 'signal') : requestSignal;
  if (!local || local === signal) {
    config.signal = signal;
    return client.request(config);
  }

  // Only active requests need listeners. Respect the usual request-over-default precedence.
  const combined = composeSignals([signal, local]);
  config.signal = combined;
  try {
    return await client.request(config);
  } finally {
    combined.unsubscribe();
  }
}

export default async function batch(client, requests, options = {}) {
  if (!utils.isArray(requests) || !utils.isPlainObject(options)) {
    invalid('batch expects an array of requests and an options object');
  }

  const limit = own(options, 'concurrency');
  const concurrency = limit === undefined ? 4 : limit;
  const signal = own(options, 'signal');
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    invalid('batch concurrency must be a positive safe integer');
  }
  if (
    signal !== undefined &&
    (!signal ||
      typeof signal.aborted !== 'boolean' ||
      !utils.isFunction(signal.addEventListener) ||
      !utils.isFunction(signal.removeEventListener))
  ) {
    invalid('batch signal must be an AbortSignal');
  }

  // Snapshot the queue and validate every entry before starting any requests.
  const queue = [];
  for (let i = 0, length = requests.length; i < length; i++) {
    const item = own(requests, i);
    if (!utils.isString(item) && !utils.isPlainObject(item)) {
      invalid('batch request at index ' + i + ' must be a URL string or a config object');
    }
    queue.push(item);
  }

  const results = new Array(queue.length);
  let next = 0;
  async function worker() {
    while (next < queue.length) {
      const index = next++;
      try {
        const value = await dispatch(client, queue[index], signal);
        results[index] = { status: 'fulfilled', value };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(concurrency, queue.length); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}
