/**
 * Possible states of the Relay.
 */
export const RelayState = {
  /** Calls run normally and failures are counted. */
  CLOSED: 'CLOSED',
  /** Calls are not attempted and fail with `RelayOpenError`. */
  OPEN: 'OPEN',
  /** A single trial call runs; its outcome closes or reopens the relay. */
  HALF_OPEN: 'HALF_OPEN',
} as const;

export type RelayState = (typeof RelayState)[keyof typeof RelayState];

/**
 * Options after the defaults are applied.
 * @internal
 */
export type InternalOptions<TFallback = any> = Required<
  Omit<RelayOptions<TFallback>, 'onFallback'>
> & { onFallback: ((error: Error) => Promise<TFallback>) | null };

/**
 * Events emitted by the Relay instance.
 */
export const RelayEvents = {
  /** The relay opened. Listeners receive the error that opened it. */
  OPEN: 'open',
  /** The relay closed after a successful trial call. */
  CLOSE: 'close',
  /** The cooldown ended and the relay lets a trial call through. */
  HALF_OPEN: 'halfOpen',
  /** A call succeeded. */
  SUCCESS: 'success',
  /** A call failed or timed out. Listeners receive the error. */
  FAILURE: 'failure',
} as const;

/**
 * Options for `new Relay(options)`.
 */
export interface RelayOptions<TFallback = any> {
  /**
   * The number of consecutive failures before opening the relay.
   * @default 5
   */
  failureThreshold?: number;

  /**
   * The time in milliseconds the relay stays OPEN before transitioning to HALF_OPEN.
   * @default 30000 (30s)
   */
  coolDownPeriod?: number;

  /**
   * The maximum time in milliseconds the function can run before being considered a failure.
   * @default 10000 (10s)
   */
  executionTimeout?: number;

  /**
   * If true, the cooldown period will increase exponentially after each
   * consecutive failure.
   * @default false
   */
  useExponentialBackoff?: boolean;

  /**
   * The maximum cooldown period in milliseconds when using exponential backoff.
   * @default 600000 (10 minutes)
   */
  maxCooldown?: number;

  /**
   * A fallback function to execute when the circuit is OPEN
   * or when a call fails.
   * It receives the error that caused the failure.
   * @default null
   */
  onFallback?: (error: Error) => Promise<TFallback>;
}

/**
 * A snapshot of the relay's metrics.
 */
export interface RelayMetrics {
  /** The current state of the relay. */
  state: RelayState;
  /** Total number of successful calls. */
  successes: number;
  /** Total number of failed calls (including timeouts). */
  failures: number;
  /** Total number of calls that timed out. */
  timeouts: number;
  /** The sum of successful and failed calls. */
  total: number;
}