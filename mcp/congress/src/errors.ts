/** Congress.gov (or api.data.gov in front of it) answered with an HTTP error. */
export class CongressHttpError extends Error {
  override readonly name = 'CongressHttpError';
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Connection failure or timeout. */
export class CongressNetworkError extends Error {
  override readonly name = 'CongressNetworkError';
  constructor(
    message: string,
    readonly timedOut = false,
  ) {
    super(message);
  }
}

export class CongressConfigError extends Error {
  override readonly name = 'CongressConfigError';
}

export function isTransient(err: unknown): boolean {
  if (err instanceof CongressNetworkError) return true;
  return err instanceof CongressHttpError && err.status >= 500;
}

function hint(err: CongressHttpError): string | undefined {
  if (err.code === 'API_KEY_MISSING' || err.code === 'API_KEY_INVALID' || err.status === 403) {
    return 'The API key was missing or rejected. Set CONGRESS_API_KEY to a key from https://api.congress.gov/sign-up/.';
  }
  if (err.status === 429 || err.code === 'OVER_RATE_LIMIT') {
    return 'Rate limit reached (5,000 requests per hour per key; DEMO_KEY allows far fewer). Wait and retry, or use your own key.';
  }
  if (err.status === 404) return 'No such record. Check the congress number, type and number.';
  if (err.status === 400) return 'A parameter was rejected. Check dates are YYYY-MM-DDTHH:MM:SSZ and types are valid.';
  return undefined;
}

export function describeError(err: unknown): string {
  if (err instanceof CongressHttpError) {
    const parts = [`Congress.gov HTTP ${err.status}${err.code ? ` ${err.code}` : ''}: ${err.message}`];
    const h = hint(err);
    if (h) parts.push(`Hint: ${h}`);
    return parts.join('\n');
  }
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
