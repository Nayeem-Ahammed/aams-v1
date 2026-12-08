export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly fieldErrors?: Record<string, string>;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors?: Record<string, string>,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.details = details;
  }
}

export interface ApiRequestOptions extends RequestInit {
  skipUnauthorizedHandler?: boolean;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let inMemoryCsrfToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function registerUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function clearClientCsrfCache(): void {
  inMemoryCsrfToken = null;
}

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

async function ensureCsrfToken(): Promise<string> {
  const fromCookie = readCookieValue('aams_csrf');
  if (fromCookie) {
    inMemoryCsrfToken = fromCookie;
    return fromCookie;
  }
  if (inMemoryCsrfToken) {
    return inMemoryCsrfToken;
  }

  const res = await fetch('/api/auth/csrf', {
    method: 'GET',
    credentials: 'include',
  });
  if (!res.ok) {
    throw new ApiError(res.status, 'CSRF_FETCH_FAILED', 'Unable to initialize security token.');
  }
  const body = (await res.json()) as { csrfToken?: string };
  const token = readCookieValue('aams_csrf') ?? body.csrfToken ?? '';
  inMemoryCsrfToken = token;
  return token;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const data = (await res.json()) as {
      error?: {
        code?: string;
        message?: string;
        fieldErrors?: Record<string, string>;
        details?: Record<string, unknown>;
      };
      errors?: unknown[];
    };
    const code = data?.error?.code ?? `HTTP_${res.status}`;
    const message = data?.error?.message ?? `Request failed with status ${res.status}.`;
    const fieldErrors = data?.error?.fieldErrors;
    const details =
      data?.error?.details ??
      (Array.isArray(data?.errors) ? { errors: data.errors } : undefined);
    return new ApiError(res.status, code, message, fieldErrors, details);
  } catch {
    return new ApiError(res.status, `HTTP_${res.status}`, `Request failed with status ${res.status}.`);
  }
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { skipUnauthorizedHandler = false, headers: customHeaders, method = 'GET', ...rest } = options;
  const upperMethod = method.toUpperCase();

  const headers = new Headers(customHeaders);
  if (!(rest.body instanceof FormData) && !headers.has('Content-Type') && rest.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  if (MUTATION_METHODS.has(upperMethod)) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      headers.set('X-CSRF-Token', csrfToken);
    }
  }

  const res = await fetch(path, {
    ...rest,
    method: upperMethod,
    credentials: 'include',
    headers,
  });

  // Update cached CSRF token if server refreshed cookie
  const latestCookieCsrf = readCookieValue('aams_csrf');
  if (latestCookieCsrf) {
    inMemoryCsrfToken = latestCookieCsrf;
  }

  if (!res.ok) {
    const apiErr = await parseErrorResponse(res);
    if (
      (res.status === 401 || apiErr.code === 'ACCOUNT_DEACTIVATED') &&
      !skipUnauthorizedHandler &&
      unauthorizedHandler
    ) {
      unauthorizedHandler();
    }
    throw apiErr;
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export interface UploadMultipartOptions extends Omit<ApiRequestOptions, 'body' | 'method'> {
  onProgress?: (percent: number) => void;
}

// Helper for multipart file uploads (used in Step B5 / M2)
export async function uploadMultipart<T>(
  path: string,
  formData: FormData,
  options: UploadMultipartOptions = {}
): Promise<T> {
  const { onProgress, skipUnauthorizedHandler = false, headers: customHeaders, ...rest } = options;

  if (!onProgress || typeof XMLHttpRequest === 'undefined') {
    return apiRequest<T>(path, {
      ...rest,
      skipUnauthorizedHandler,
      headers: customHeaders,
      method: 'POST',
      body: formData,
    });
  }

  const csrfToken = await ensureCsrfToken();

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path, true);
    xhr.withCredentials = true;

    if (csrfToken) {
      xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    }
    if (customHeaders) {
      const hdrs = new Headers(customHeaders);
      hdrs.forEach((value, key) => {
        if (key.toLowerCase() !== 'content-type') {
          xhr.setRequestHeader(key, value);
        }
      });
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      const latestCookieCsrf = readCookieValue('aams_csrf');
      if (latestCookieCsrf) {
        inMemoryCsrfToken = latestCookieCsrf;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        if (xhr.status === 204 || !xhr.responseText) {
          resolve(undefined as T);
          return;
        }
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new ApiError(xhr.status, 'INVALID_RESPONSE', 'Unexpected server response.'));
        }
        return;
      }

      let apiErr: ApiError;
      try {
        const data = JSON.parse(xhr.responseText) as {
          error?: {
            code?: string;
            message?: string;
            fieldErrors?: Record<string, string>;
          };
        };
        apiErr = new ApiError(
          xhr.status,
          data?.error?.code ?? `HTTP_${xhr.status}`,
          data?.error?.message ?? `Request failed with status ${xhr.status}.`,
          data?.error?.fieldErrors
        );
      } catch {
        apiErr = new ApiError(
          xhr.status,
          `HTTP_${xhr.status}`,
          `Request failed with status ${xhr.status}.`
        );
      }

      if (
        (xhr.status === 401 || apiErr.code === 'ACCOUNT_DEACTIVATED') &&
        !skipUnauthorizedHandler &&
        unauthorizedHandler
      ) {
        unauthorizedHandler();
      }
      reject(apiErr);
    };

    xhr.onerror = () => {
      reject(new ApiError(0, 'NETWORK_ERROR', 'Network error while uploading document.'));
    };

    xhr.send(formData);
  });
}

