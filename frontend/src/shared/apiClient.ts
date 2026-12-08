import type { ApiErrorResponse } from '@starsglu/contracts';

let sessionIdleTimeoutHandler: (() => void) | null = null;

export function setSessionIdleTimeoutHandler(handler: (() => void) | null): void {
  sessionIdleTimeoutHandler = handler;
}

function notifyIfSessionIdleTimeout(status: number, code: string | undefined): void {
  if (status === 401 && code === 'SESSION_IDLE_TIMEOUT') {
    sessionIdleTimeoutHandler?.();
  }
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);

  if (
    init.body !== undefined &&
    !(init.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');

  if (!response.ok) {
    if (isJson) {
      let parsed: Partial<ApiErrorResponse> | null = null;
      try {
        parsed = (await response.json()) as Partial<ApiErrorResponse>;
      } catch {
        parsed = null;
      }

      if (parsed?.error) {
        notifyIfSessionIdleTimeout(response.status, parsed.error.code);
        throw new ApiClientError(
          response.status,
          parsed.error.code ?? `HTTP_${response.status}`,
          parsed.error.message ?? response.statusText ?? 'Request failed',
          parsed.error.details,
        );
      }
    }

    throw new ApiClientError(
      response.status,
      `HTTP_${response.status}`,
      response.statusText || 'Request failed',
    );
  }

  if (!isJson) {
    return (await response.text()) as unknown as T;
  }

  return (await response.json()) as T;
}

export async function apiFetchBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const headers = new Headers(init.headers);
  if (
    init.body !== undefined &&
    !(init.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      let parsed: Partial<ApiErrorResponse> | null = null;
      try {
        parsed = (await response.json()) as Partial<ApiErrorResponse>;
      } catch {
        parsed = null;
      }
      if (parsed?.error) {
        notifyIfSessionIdleTimeout(response.status, parsed.error.code);
        throw new ApiClientError(
          response.status,
          parsed.error.code ?? `HTTP_${response.status}`,
          parsed.error.message ?? response.statusText ?? 'Request failed',
          parsed.error.details,
        );
      }
    }
    throw new ApiClientError(
      response.status,
      `HTTP_${response.status}`,
      response.statusText || 'Request failed',
    );
  }

  return response.blob();
}
