import { clampTimerDelay, MAX_TIMER_DELAY, monotonicNow } from '../timers';
import { decorateMethod, LayerRank } from './pipeline';
import { assertInteger, assertNumber } from './validate';

/**
 * Options for `@Cache`.
 */
export interface CacheOptions {
  /**
   * Time in milliseconds a result stays cached.
   */
  ttl: number;
  /**
   * Builds the cache key from the call arguments. Throw to skip the cache
   * for a call.
   * @default defaultCacheKey
   */
  key?: (...args: any[]) => string;
  /**
   * Maximum number of entries kept per instance. When exceeded, the least
   * recently used entry is evicted.
   * @default Infinity
   */
  maxSize?: number;
  /**
   * Time in milliseconds an expired entry is kept after `ttl`. Within that
   * window a fresh call is still made, and the old value is returned only
   * if that call fails (including `RelayOpenError`).
   * @default 0
   */
  staleIfError?: number;
  /**
   * Called when a stale value is returned instead of an error. Receives the
   * error and the cache key. Useful for logging.
   */
  onStale?: (error: unknown, key: string) => void;
}

/**
 * The default `@Cache` key: a JSON encoding of the arguments that keeps
 * values JSON would conflate apart (`undefined`/`null`, `NaN`, `Infinity`,
 * `-0`, bigint). Only primitives, arrays, plain objects and valid `Date`s are
 * encoded. Anything else (class instances, `Map`, `Set`, typed arrays,
 * `Buffer`, functions, symbols, invalid dates, circular structures) could
 * collide with a different value, so it throws and the call goes through
 * uncached. Pass a custom `key` for those.
 */
export function defaultCacheKey(...args: any[]): string {
  return JSON.stringify(args, function (this: any, property: string, value: any) {
    // `value` has already gone through `toJSON`; inspect the raw value.
    const raw = this[property];

    switch (typeof raw) {
      case 'undefined':
        return { [TAG]: 'undefined' };
      case 'bigint':
        return { [TAG]: 'bigint', value: raw.toString() };
      case 'number':
        if (!Number.isFinite(raw) || Object.is(raw, -0)) {
          return { [TAG]: 'number', value: Object.is(raw, -0) ? '-0' : String(raw) };
        }
        return value;
      case 'function':
      case 'symbol':
        throw new TypeError(`Cannot build a cache key from a ${typeof raw} argument.`);
      case 'object':
        return encodeObject(raw, value);
      default:
        return value;
    }
  });
}

function encodeObject(raw: object | null, value: any): any {
  if (raw === null || Array.isArray(raw)) {
    return value;
  }

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new TypeError('Cannot build a cache key from an invalid Date.');
    }
    return { [TAG]: 'date', value: raw.toISOString() };
  }

  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(
      'Cannot build a cache key from a non-plain object; pass a custom `key` to @Cache.'
    );
  }
  if (Object.prototype.hasOwnProperty.call(raw, TAG)) {
    throw new TypeError(`Cannot build a cache key from an object with a "${TAG}" property.`);
  }
  return value;
}

const TAG = '__surgeKitCacheKey';

interface CacheEntry {
  value: any;
  expiresAt: number;
  staleUntil: number;
  settled: boolean;
  timer?: NodeJS.Timeout;
  /**
   * While this entry is pending: the last successful entry it replaced, to
   * fall back to if it fails.
   */
  lastGood?: CacheEntry;
}

/**
 * Method decorator that memoizes results in memory for `ttl` milliseconds,
 * keyed by the call arguments.
 *
 * - Cache hits skip every other surge-kit layer (`@UseRelay`, `@RateLimit`, ...).
 * - Only successful results are kept: a rejected Promise or a thrown error is
 *   never cached, and `@Fallback` results are never cached either.
 * - Concurrent calls with the same key share the same pending Promise.
 * - With `staleIfError`, an expired entry is kept for that many more
 *   milliseconds and returned when the call fails, instead of the error. A
 *   successful call still replaces it.
 * - Entries are removed after `ttl + staleIfError`, so the cache does not grow
 *   forever. Use `maxSize` to also bound the number of entries.
 * - Each instance has its own cache. If the key cannot be built (see
 *   `defaultCacheKey`), the call goes through uncached.
 *
 * This is a small resilience cache, not a replacement for a shared store
 * like Redis.
 *
 * @example
 * class ProductService {
 *   // Fresh for 5s; if a call fails after that, the last good value is
 *   // returned for up to 60s more.
 *   @Cache({ ttl: 5000, staleIfError: 60000 })
 *   @UseRelay()
 *   async getProductDetails(id: string) { ... }
 * }
 */
export function Cache(options: CacheOptions): any {
  const { ttl, key = defaultCacheKey, maxSize = Infinity, staleIfError = 0, onStale } = options;

  assertNumber('Cache', 'ttl', ttl, 1);
  if (ttl > MAX_TIMER_DELAY) {
    throw new TypeError(`@Cache: "ttl" must be at most ${MAX_TIMER_DELAY}ms (about 24.8 days), got ${ttl}.`);
  }
  if (maxSize !== Infinity) {
    assertInteger('Cache', 'maxSize', maxSize, 1);
  }

  assertNumber('Cache', 'staleIfError', staleIfError, 0);
  if (ttl + staleIfError > MAX_TIMER_DELAY) {
    throw new TypeError(
      `@Cache: "ttl" + "staleIfError" must be at most ${MAX_TIMER_DELAY}ms (about 24.8 days), got ${ttl + staleIfError}.`
    );
  }

  return function (
    _target: any,
    propertyKey: unknown,
    descriptor?: PropertyDescriptor
  ): any {
    const stores = new WeakMap<object, Map<string, CacheEntry>>();
    const sharedStore = new Map<string, CacheEntry>();

    const storeFor = (instance: any): Map<string, CacheEntry> => {
      if (instance === null || (typeof instance !== 'object' && typeof instance !== 'function')) {
        return sharedStore;
      }
      let store = stores.get(instance);
      if (!store) {
        store = new Map();
        stores.set(instance, store);
      }
      return store;
    };

    const remove = (store: Map<string, CacheEntry>, cacheKey: string, entry: CacheEntry) => {
      if (store.get(cacheKey) === entry) {
        clearTimeout(entry.timer);
        store.delete(cacheKey);
      }
    };

    const insert = (store: Map<string, CacheEntry>, cacheKey: string, entry: CacheEntry, lifetime: number) => {
      // The options validation already keeps this delay in range; the clamp
      // guards it in case that validation ever changes.
      entry.timer = setTimeout(() => remove(store, cacheKey, entry), clampTimerDelay(lifetime));
      // Expiry timers alone should not keep the process alive.
      entry.timer.unref();
      store.set(cacheKey, entry);
    };

    return decorateMethod('Cache', propertyKey, descriptor, LayerRank.CACHE, (next) => (invocation) => {
      let cacheKey: string;
      try {
        cacheKey = key(...invocation.args);
      } catch {
        return next(invocation);
      }

      const store = storeFor(invocation.thisArg);
      const hit = store.get(cacheKey);
      if (hit && hit.expiresAt > monotonicNow()) {
        // Re-insert to mark it as most recently used.
        store.delete(cacheKey);
        store.set(cacheKey, hit);
        return hit.value;
      }
      // A pending refresh that outlived its ttl still knows the last good value.
      const lastGood = hit?.settled ? hit : hit?.lastGood;
      const stale = lastGood && lastGood.staleUntil > monotonicNow() ? lastGood : undefined;
      // The stale entry leaves the store (and its timer) too: it lives on only
      // through this call, which puts it back if the call fails.
      if (hit) {
        remove(store, cacheKey, hit);
      }

      const fallBack = (error: unknown, restore: boolean) => {
        const remaining = stale ? stale.staleUntil - monotonicNow() : 0;
        if (!stale || remaining <= 0) {
          throw error;
        }
        if (restore) {
          insert(store, cacheKey, stale, remaining);
        }
        try {
          onStale?.(error, cacheKey);
        } catch {
          // A failing onStale (e.g. a broken logger) must not turn the stale value into an error.
        }
        return stale.value;
      };

      let value: any;
      try {
        value = next(invocation);
      } catch (error) {
        return fallBack(error, true);
      }
      const isAsync = Boolean(value && typeof value.then === 'function');

      const now = monotonicNow();
      const entry: CacheEntry = {
        value,
        expiresAt: now + ttl,
        staleUntil: now + ttl + staleIfError,
        settled: !isAsync,
        lastGood: isAsync ? stale : undefined,
      };
      insert(store, cacheKey, entry, ttl + staleIfError);

      if (store.size > maxSize) {
        const [oldestKey, oldest] = store.entries().next().value as [string, CacheEntry];
        remove(store, oldestKey, oldest);
      }

      if (isAsync) {
        // Callers sharing this pending call must all get the stale value on
        // failure, so the stored Promise is the one that falls back to it.
        entry.value = value.then(
          (result: any) => {
            entry.settled = true;
            entry.lastGood = undefined;
            return result;
          },
          (error: unknown) => {
            // Only restore the stale entry if nothing replaced or evicted this one.
            const owner = store.get(cacheKey) === entry;
            remove(store, cacheKey, entry);
            return fallBack(error, owner);
          }
        );
      }

      return entry.value;
    });
  };
}
