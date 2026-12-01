/** Invalid server configuration (environment variables). */
export class SsmConfigError extends Error {
  override readonly name = 'SsmConfigError';
}

/** HTTP-level failure from the SSM Search gateway (401, 429, 5xx, non-JSON). */
export class SsmHttpError extends Error {
  override readonly name = 'SsmHttpError';
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The gateway answered 200 but the payload reports an error. */
export class SsmApiError extends Error {
  override readonly name = 'SsmApiError';
  constructor(
    message: string,
    readonly successCode?: string,
  ) {
    super(message);
  }
}

/** Connection failure or timeout. */
export class SsmNetworkError extends Error {
  override readonly name = 'SsmNetworkError';
}

/** Input that can never be a valid registration number. */
export class SsmInputError extends Error {
  override readonly name = 'SsmInputError';
}

export function describeError(err: unknown): string {
  if (err instanceof SsmHttpError) {
    const hint =
      err.status === 401 || err.status === 403
        ? ' Check SSM_API_KEY and SSM_API_SECRET, and that the key belongs to the selected SSM_ENV.'
        : err.status === 429
          ? ' Rate limited by SSM Search; retry later.'
          : '';
    return `${err.name} (HTTP ${err.status}): ${err.message}.${hint}`;
  }
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
