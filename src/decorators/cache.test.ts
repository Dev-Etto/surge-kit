import { RelayOpenError } from '../errors';
import { Relay } from '../relay';
import { RelayState } from '../types';
import { Cache, CacheOptions, defaultCacheKey } from './cache';
import { Fallback } from './fallback';
import { UseRelay } from './use-relay';

jest.useFakeTimers();

describe('@Cache', () => {
  afterEach(() => {
    jest.clearAllTimers();
  });

  it('should return the cached result within the ttl and call again after it', async () => {
    const fn = jest.fn(async (id: string) => `product-${id}`);
    class Service {
      @Cache({ ttl: 1000 })
      async get(id: string) { return fn(id); }
    }
    const service = new Service();

    await expect(service.get('1')).resolves.toBe('product-1');
    jest.advanceTimersByTime(999);
    await expect(service.get('1')).resolves.toBe('product-1');
    expect(fn).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    await expect(service.get('1')).resolves.toBe('product-1');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('should key entries by arguments', async () => {
    const fn = jest.fn(async (a: number, b: number) => a + b);
    class Service {
      @Cache({ ttl: 1000 })
      async sum(a: number, b: number) { return fn(a, b); }
    }
    const service = new Service();

    await service.sum(1, 2);
    await service.sum(2, 1);
    await service.sum(1, 2);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('should share a pending Promise between concurrent calls', async () => {
    const fn = jest.fn(async () => 'value');
    class Service {
      @Cache({ ttl: 1000 })
      async get() { return fn(); }
    }
    const service = new Service();

    const [a, b] = await Promise.all([service.get(), service.get()]);
    expect([a, b]).toEqual(['value', 'value']);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should not cache rejections or synchronous throws', async () => {
    let fail = true;
    class Service {
      @Cache({ ttl: 1000 })
      async getAsync() {
        if (fail) throw new Error('async');
        return 'ok';
      }

      @Cache({ ttl: 1000 })
      getSync() {
        if (fail) throw new Error('sync');
        return 'ok';
      }
    }
    const service = new Service();

    await expect(service.getAsync()).rejects.toThrow('async');
    expect(() => service.getSync()).toThrow('sync');

    fail = false;
    await expect(service.getAsync()).resolves.toBe('ok');
    expect(service.getSync()).toBe('ok');
  });

  it('should keep synchronous methods synchronous', () => {
    const fn = jest.fn((n: number) => n * 2);
    class Service {
      @Cache({ ttl: 1000 })
      double(n: number) { return fn(n); }
    }
    const service = new Service();

    expect(service.double(2)).toBe(4);
    expect(service.double(2)).toBe(4);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should keep a separate cache per instance', async () => {
    class Service {
      constructor(private name: string) {}

      @Cache({ ttl: 1000 })
      async get() { return this.name; }
    }

    await expect(new Service('a').get()).resolves.toBe('a');
    await expect(new Service('b').get()).resolves.toBe('b');
  });

  it('should use a shared cache when called without an instance', () => {
    const fn = jest.fn(() => 'value');
    class Service {
      @Cache({ ttl: 1000 })
      get() { return fn(); }
    }
    const { get } = new Service();

    get.call(undefined);
    get.call(undefined);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should use a custom key and bypass the cache when the key cannot be built', async () => {
    const fn = jest.fn(async (user: { id: number }) => user.id);
    class Service {
      @Cache({ ttl: 1000, key: (user: { id: number }) => String(user.id) })
      async get(user: { id: number }) { return fn(user); }

      @Cache({ ttl: 1000 })
      async getDefaultKey(user: unknown) { return fn(user as { id: number }); }
    }
    const service = new Service();

    await service.get({ id: 1 });
    await service.get({ id: 1 });
    expect(fn).toHaveBeenCalledTimes(1);

    const circular: any = { id: 2 };
    circular.self = circular;
    await service.getDefaultKey(circular);
    await service.getDefaultKey(circular);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('should evict the least recently used entry beyond maxSize', async () => {
    const fn = jest.fn(async (id: string) => id);
    class Service {
      @Cache({ ttl: 1000, maxSize: 2 })
      async get(id: string) { return fn(id); }
    }
    const service = new Service();

    await service.get('a');
    await service.get('b');
    await service.get('a'); // 'a' becomes the most recently used
    await service.get('c'); // evicts 'b'
    expect(fn).toHaveBeenCalledTimes(3);

    await service.get('a');
    await service.get('c');
    expect(fn).toHaveBeenCalledTimes(3);

    await service.get('b');
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('should ignore an expired entry even if its timer has not fired yet', async () => {
    const fn = jest.fn(async () => 'value');
    class Service {
      @Cache({ ttl: 1000 })
      async get() { return fn(); }
    }
    const service = new Service();

    await service.get();
    const now = performance.now();
    const clock = jest.spyOn(performance, 'now').mockReturnValue(now + 1000);
    await service.get();
    clock.mockRestore();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('should not be affected by system clock changes', async () => {
    const fn = jest.fn(async () => 'value');
    class Service {
      @Cache({ ttl: 1000 })
      async get() { return fn(); }
    }
    const service = new Service();

    await service.get();
    jest.setSystemTime(Date.now() + 3600_000);
    await service.get();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should reject a ttl that setTimeout cannot represent', () => {
    expect(() => Cache({ ttl: 2 ** 31 })).toThrow('"ttl" must be at most');
    expect(() => Cache({ ttl: Infinity })).toThrow('"ttl" must be at most');
    expect(() => Cache({ ttl: 2 ** 31 - 1 })).not.toThrow();
  });

  describe('default key', () => {
    class Point {
      constructor(public x: number, public y: number) {}
    }
    class Opaque {}

    it.each([
      ['null and undefined', [null], [undefined]],
      ['a missing argument and undefined', [], [undefined]],
      ['NaN and null', [NaN], [null]],
      ['Infinity and -Infinity', [Infinity], [-Infinity]],
      ['0 and -0', [0], [-0]],
      ['a bigint and a string', [BigInt(1)], ['1']],
      ['an undefined property and a missing one', [{ a: undefined }], [{}]],
      ['different plain objects', [{ a: 1 }], [{ a: 2 }]],
    ])('should tell apart %s', (_, first, second) => {
      expect(defaultCacheKey(...first)).not.toBe(defaultCacheKey(...second));
    });

    it.each([
      ['a valid Date and its ISO string', [new Date(0)], [new Date(0).toISOString()]],
      ['two dates', [new Date(0)], [new Date(1)]],
      ['a plain object and an array with the same entries', [{ 0: 1, 1: 2 }], [[1, 2]]],
    ])('should also tell apart %s', (_, first, second) => {
      expect(defaultCacheKey(...first)).not.toBe(defaultCacheKey(...second));
    });

    it('should encode equal plain values to the same key', () => {
      expect(defaultCacheKey({ a: [1, { b: new Date(0) }] }, null)).toBe(
        defaultCacheKey({ a: [1, { b: new Date(0) }] }, null)
      );
      expect(defaultCacheKey(Object.assign(Object.create(null), { a: 1 }))).toBe(
        defaultCacheKey({ a: 1 })
      );
    });

    it.each([
      ['a Map', new Map([[1, 2]])],
      ['a Map nested in a plain object', { inner: new Map() }],
      ['a Set', new Set([1])],
      ['a function', () => 1],
      ['a symbol', Symbol('s')],
      ['an instance without own properties', new Opaque()],
      ['an instance with own properties', new Point(1, 2)],
      ['an invalid Date', new Date(NaN)],
      ['a typed array', new Uint8Array([1, 2])],
      ['a Buffer', Buffer.from([7])],
      ['an object spoofing the internal tag', { __surgeKitCacheKey: 'undefined' }],
    ])('should refuse %s so the call goes uncached', (_, value) => {
      expect(() => defaultCacheKey(value)).toThrow(TypeError);
    });

    it('should not return the result of another call for lossy arguments', async () => {
      class Service {
        @Cache({ ttl: 1000 })
        async size(collection: Map<number, number>) { return collection.size; }
      }
      const service = new Service();

      await expect(service.size(new Map([[1, 2]]))).resolves.toBe(1);
      await expect(service.size(new Map())).resolves.toBe(0);
    });
  });

  it('should serve cache hits without going through an OPEN relay', async () => {
    const relay = new Relay({ failureThreshold: 1 });
    let fail = false;

    class Service {
      @UseRelay(relay)
      @Cache({ ttl: 1000 })
      async get(id: string) {
        if (fail) throw new Error('down');
        return id;
      }
    }
    const service = new Service();

    await service.get('cached');
    fail = true;
    await expect(service.get('other')).rejects.toThrow('down');
    expect(relay.state).toBe(RelayState.OPEN);

    await expect(service.get('cached')).resolves.toBe('cached');
    relay.cleanup();
  });

  it('should never cache fallback results', async () => {
    const fn = jest.fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue('fresh');

    class Service {
      @Cache({ ttl: 1000 })
      @Fallback(() => 'fallback')
      async get() { return fn(); }
    }
    const service = new Service();

    await expect(service.get()).resolves.toBe('fallback');
    await expect(service.get()).resolves.toBe('fresh');
    await expect(service.get()).resolves.toBe('fresh');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ ttl: 0 }, '"ttl" must be a number >= 1'],
    [{ ttl: 1000, maxSize: 0 }, '"maxSize" must be an integer >= 1'],
  ])('should reject invalid options %p', (options, message) => {
    expect(() => Cache(options as any)).toThrow(message);
  });

  describe('staleIfError', () => {
    const down = new Error('down');

    function createService(options: Partial<CacheOptions> = {}) {
      const state = { fail: false, calls: 0 };
      const fn = jest.fn(async (id: string) => {
        state.calls++;
        if (state.fail) throw down;
        return `${id}-${state.calls}`;
      });
      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000, ...options })
        async get(id: string) { return fn(id); }
      }
      return { service: new Service(), fn, state };
    }

    it('should serve the stale value when the call fails after the ttl', async () => {
      const onStale = jest.fn();
      const { service, fn, state } = createService({ onStale });

      await expect(service.get('a')).resolves.toBe('a-1');
      jest.advanceTimersByTime(1000);
      state.fail = true;

      await expect(service.get('a')).resolves.toBe('a-1');
      expect(fn).toHaveBeenCalledTimes(2);
      expect(onStale).toHaveBeenCalledWith(down, defaultCacheKey('a'));
    });

    it('should return the fresh value when the call succeeds within the stale window', async () => {
      const onStale = jest.fn();
      const { service } = createService({ onStale });

      await service.get('a');
      jest.advanceTimersByTime(1000);

      await expect(service.get('a')).resolves.toBe('a-2');
      expect(onStale).not.toHaveBeenCalled();
    });

    it('should keep calling the service while it serves the stale value', async () => {
      const { service, fn, state } = createService();

      await service.get('a');
      jest.advanceTimersByTime(1000);
      state.fail = true;

      await expect(service.get('a')).resolves.toBe('a-1');
      await expect(service.get('a')).resolves.toBe('a-1');
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('should stop serving the stale value after ttl + staleIfError', async () => {
      const { service, state } = createService();

      await service.get('a');
      jest.advanceTimersByTime(6000);
      state.fail = true;

      await expect(service.get('a')).rejects.toBe(down);
    });

    it('should give the stale value to every caller sharing a failing call', async () => {
      const onStale = jest.fn();
      const { service, fn, state } = createService({ onStale });

      await service.get('a');
      jest.advanceTimersByTime(1000);
      state.fail = true;

      const results = await Promise.all([service.get('a'), service.get('a')]);
      expect(results).toEqual(['a-1', 'a-1']);
      expect(fn).toHaveBeenCalledTimes(2);
      expect(onStale).toHaveBeenCalledTimes(1);
    });

    it('should serve the stale value synchronously for synchronous methods', () => {
      let fail = false;
      const fn = jest.fn(() => {
        if (fail) throw down;
        return 'value';
      });
      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000 })
        get() { return fn(); }
      }
      const service = new Service();

      expect(service.get()).toBe('value');
      jest.advanceTimersByTime(1000);
      fail = true;

      expect(service.get()).toBe('value');
      expect(service.get()).toBe('value');
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('should serve the stale value while the relay is OPEN', async () => {
      const relay = new Relay({ failureThreshold: 1 });
      const onStale = jest.fn();
      let fail = false;

      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000, onStale })
        @UseRelay(relay)
        async get(id: string) {
          if (fail) throw down;
          return id;
        }
      }
      const service = new Service();

      await service.get('a');
      jest.advanceTimersByTime(1000);
      fail = true;

      await expect(service.get('a')).resolves.toBe('a');
      expect(relay.state).toBe(RelayState.OPEN);

      await expect(service.get('a')).resolves.toBe('a');
      expect(onStale).toHaveBeenLastCalledWith(expect.any(RelayOpenError), defaultCacheKey('a'));
      relay.cleanup();
    });

    it('should only run @Fallback when there is no usable stale value', async () => {
      const fn = jest.fn()
        .mockResolvedValueOnce('fresh')
        .mockRejectedValue(down);
      const fallback = jest.fn(() => 'fallback');

      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000 })
        @Fallback(fallback)
        async get() { return fn(); }
      }
      const service = new Service();

      await service.get();
      jest.advanceTimersByTime(1000);
      await expect(service.get()).resolves.toBe('fresh');
      expect(fallback).not.toHaveBeenCalled();

      jest.advanceTimersByTime(5000);
      await expect(service.get()).resolves.toBe('fallback');
    });

    it('should move a refreshed stale entry to the most recently used position', async () => {
      const { service, fn } = createService({ maxSize: 2 });

      await service.get('a');
      await service.get('b');
      jest.advanceTimersByTime(1000);

      await service.get('a'); // refreshed: 'a' becomes the most recently used
      await service.get('c'); // evicts 'b', not 'a'
      expect(fn).toHaveBeenCalledTimes(4);

      await service.get('a');
      expect(fn).toHaveBeenCalledTimes(4);
      await service.get('b');
      expect(fn).toHaveBeenCalledTimes(5);
    });

    it('should not restore the stale entry once maxSize evicted the pending call', async () => {
      let rejectRefresh!: (error: Error) => void;
      const fn = jest.fn()
        .mockResolvedValueOnce('stale')
        .mockReturnValueOnce(new Promise((_resolve, reject) => { rejectRefresh = reject; }))
        .mockRejectedValue(down);

      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000, maxSize: 1 })
        async get(id: string) { return id === 'a' ? fn() : id; }
      }
      const service = new Service();

      await service.get('a');
      jest.advanceTimersByTime(1000);

      const refresh = service.get('a');
      await service.get('b'); // evicts the pending 'a' entry
      rejectRefresh(down);

      await expect(refresh).resolves.toBe('stale');
      // 'a' was evicted, so it must not come back as a stale entry.
      await expect(service.get('a')).rejects.toBe(down);
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('should not use a pending entry as the stale value', async () => {
      let resolveFirst!: (value: string) => void;
      const fn = jest.fn()
        .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
        .mockRejectedValueOnce(down);

      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000 })
        async get() { return fn(); }
      }
      const service = new Service();

      const first = service.get();
      jest.advanceTimersByTime(1000);

      await expect(service.get()).rejects.toBe(down);
      resolveFirst('late');
      await expect(first).resolves.toBe('late');
    });

    it('should not serve the stale value when the window ends during the call', async () => {
      let rejectRefresh!: (error: Error) => void;
      const fn = jest.fn()
        .mockResolvedValueOnce('stale')
        .mockReturnValueOnce(new Promise((_resolve, reject) => { rejectRefresh = reject; }));

      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000 })
        async get() { return fn(); }
      }
      const service = new Service();

      await service.get();
      jest.advanceTimersByTime(1000);
      const refresh = service.get();
      jest.advanceTimersByTime(5000);
      rejectRefresh(down);

      await expect(refresh).rejects.toBe(down);
    });

    it('should still serve the stale value when onStale throws', async () => {
      const onStale = jest.fn(() => { throw new Error('logger down'); });
      const { service, state } = createService({ onStale });

      await service.get('a');
      jest.advanceTimersByTime(1000);
      state.fail = true;

      await expect(service.get('a')).resolves.toBe('a-1');
      expect(onStale).toHaveBeenCalledTimes(1);
    });

    it('should keep the last good value while a refresh is pending past its ttl', async () => {
      const fn = jest.fn()
        .mockResolvedValueOnce('good')
        .mockReturnValueOnce(new Promise(() => {}))
        .mockRejectedValue(down);

      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000 })
        async get() { return fn(); }
      }
      const service = new Service();

      await service.get();
      jest.advanceTimersByTime(1000);
      void service.get(); // a slow refresh that never settles
      jest.advanceTimersByTime(1000);

      await expect(service.get()).resolves.toBe('good');
      expect(fn).toHaveBeenCalledTimes(3);
    });

    it('should not keep timers for entries that were replaced', async () => {
      const { service } = createService({ maxSize: 1 });

      for (let i = 0; i < 5; i++) {
        await service.get('a');
        jest.advanceTimersByTime(1000);
      }

      expect(jest.getTimerCount()).toBe(1);
    });

    it('should expire a restored stale entry at its original deadline', async () => {
      const { service, state } = createService();

      await service.get('a');
      jest.advanceTimersByTime(1000);
      state.fail = true;
      await expect(service.get('a')).resolves.toBe('a-1');

      jest.advanceTimersByTime(5000);
      expect(jest.getTimerCount()).toBe(0);
      await expect(service.get('a')).rejects.toBe(down);
    });

    it('should not serve a synchronous stale value when the window ends during the call', () => {
      let fail = false;
      const fn = jest.fn(() => {
        if (fail) {
          jest.advanceTimersByTime(1000);
          throw down;
        }
        return 'value';
      });
      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000 })
        get() { return fn(); }
      }
      const service = new Service();

      service.get();
      jest.advanceTimersByTime(5500);
      fail = true;

      expect(() => service.get()).toThrow(down);
    });

    it('should mark a synchronous stale value as recently used', () => {
      let fail = false;
      const fn = jest.fn((id: string) => {
        if (fail) throw down;
        return id;
      });
      class Service {
        @Cache({ ttl: 1000, staleIfError: 5000, maxSize: 2 })
        get(id: string) { return fn(id); }
      }
      const service = new Service();

      service.get('a');
      service.get('b');
      jest.advanceTimersByTime(1000);
      fail = true;
      expect(service.get('a')).toBe('a'); // stale: 'a' becomes the most recently used

      fail = false;
      service.get('c'); // evicts 'b', not 'a'
      fail = true;
      expect(service.get('a')).toBe('a');
      expect(() => service.get('b')).toThrow(down);
    });

    it.each([
      [{ ttl: 1000, staleIfError: -1 }, '"staleIfError" must be a number >= 0'],
      [{ ttl: 1000, staleIfError: Infinity }, '"ttl" + "staleIfError" must be at most'],
      [{ ttl: 2 ** 31 - 1, staleIfError: 1 }, '"ttl" + "staleIfError" must be at most'],
    ])('should reject invalid options %p', (options, message) => {
      expect(() => Cache(options)).toThrow(message);
    });

    it('should accept a ttl + staleIfError that setTimeout can represent', () => {
      expect(() => Cache({ ttl: 2 ** 31 - 2, staleIfError: 1 })).not.toThrow();
    });
  });
});
