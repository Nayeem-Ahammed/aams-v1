// DEV-ONLY: removed after B1 is confirmed
import { useState } from 'react';
import { Alert, Button, Card, ErrorState, LoadingState } from '../../components';

interface SmokeState {
  loading: boolean;
  error: string | null;
  result: unknown;
}

const initialSmokeState: SmokeState = {
  loading: false,
  error: null,
  result: null,
};

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { rawText: text };
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' &&
      parsed !== null &&
      'error' in parsed &&
      typeof (parsed as { error?: { message?: string } }).error?.message === 'string'
        ? (parsed as { error: { message: string } }).error.message
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }

  return parsed;
}

export function DevServerCheckPage() {
  const [health, setHealth] = useState<SmokeState>(initialSmokeState);
  const [cookieState, setCookieState] = useState<SmokeState>(initialSmokeState);
  const [cookieMode, setCookieMode] = useState<'auto' | 'lax' | 'none'>('auto');
  const [persistState, setPersistState] = useState<SmokeState>(initialSmokeState);

  async function handleCheckHealth() {
    setHealth({ loading: true, error: null, result: null });
    try {
      const data = await fetchJson('/api/health');
      setHealth({ loading: false, error: null, result: data });
    } catch (err) {
      setHealth({
        loading: false,
        error: err instanceof Error ? err.message : 'Health check failed.',
        result: null,
      });
    }
  }

  async function handleCookieTest() {
    setCookieState({ loading: true, error: null, result: null });
    try {
      const postResult = await fetchJson('/api/health/cookie-smoke', {
        method: 'POST',
        body: JSON.stringify({ mode: cookieMode }),
      });
      const getResult = await fetchJson('/api/health/cookie-smoke', {
        method: 'GET',
      });
      setCookieState({
        loading: false,
        error: null,
        result: {
          postSetCookie: postResult,
          getReceivedCookie: getResult,
        },
      });
    } catch (err) {
      setCookieState({
        loading: false,
        error: err instanceof Error ? err.message : 'Cookie test failed.',
        result: null,
      });
    }
  }

  async function handlePersistWrite() {
    setPersistState({ loading: true, error: null, result: null });
    try {
      const writeResult = await fetchJson('/api/health/persist-smoke', {
        method: 'POST',
      });
      setPersistState({
        loading: false,
        error: null,
        result: {
          action: 'WRITE',
          writeResult,
        },
      });
    } catch (err) {
      setPersistState({
        loading: false,
        error: err instanceof Error ? err.message : 'Persistence write failed.',
        result: null,
      });
    }
  }

  async function handlePersistRead() {
    setPersistState({ loading: true, error: null, result: null });
    try {
      const readResult = await fetchJson('/api/health/persist-smoke', {
        method: 'GET',
      });
      setPersistState({
        loading: false,
        error: null,
        result: {
          action: 'READ',
          readResult,
        },
      });
    } catch (err) {
      setPersistState({
        loading: false,
        error: err instanceof Error ? err.message : 'Persistence read failed.',
        result: null,
      });
    }
  }

  async function handlePersistWriteThenRead() {
    setPersistState({ loading: true, error: null, result: null });
    try {
      const writeResult = await fetchJson('/api/health/persist-smoke', {
        method: 'POST',
      });
      const readResult = await fetchJson('/api/health/persist-smoke', {
        method: 'GET',
      });
      setPersistState({
        loading: false,
        error: null,
        result: {
          action: 'WRITE_THEN_READ',
          writeResult,
          readResult,
        },
      });
    } catch (err) {
      setPersistState({
        loading: false,
        error: err instanceof Error ? err.message : 'Persistence test failed.',
        result: null,
      });
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <Alert variant="warning" title="DEV-ONLY: B1 Server & Iframe Smoke Check">
        DEV-ONLY: removed after B1 is confirmed. Use this diagnostic page to verify Express
        connectivity, cookie behavior inside the preview iframe, and disk JSON persistence across
        server restarts.
      </Alert>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {/* 1. Health Check */}
        <Card banner="1. Health Check">
          <div className="space-y-4">
            <p className="text-sm text-cou-text-muted">
              Calls <code>GET /api/health</code> on the same origin as this React app.
            </p>
            <Button
              variant="primary"
              onClick={handleCheckHealth}
              loading={health.loading}
              className="w-full sm:w-auto"
            >
              Check health
            </Button>

            {health.loading && <LoadingState rows={2} label="Checking server health" />}
            {health.error && <ErrorState message={health.error} onRetry={handleCheckHealth} />}
            {health.result !== null && (
              <pre className="overflow-x-auto rounded-[4px] border border-cou-border bg-cou-bg-page p-3 font-mono text-xs text-cou-text-main">
                {JSON.stringify(health.result, null, 2)}
              </pre>
            )}
          </div>
        </Card>

        {/* 2. Cookie Test */}
        <Card banner="2. Cookie Test (POST then GET)">
          <div className="space-y-4">
            <p className="text-sm text-cou-text-muted">
              Sends <code>POST /api/health/cookie-smoke</code> then{' '}
              <code>GET /api/health/cookie-smoke</code> with <code>credentials: include</code>.
            </p>

            <div className="space-y-1.5">
              <label
                htmlFor="cookie-mode-select"
                className="block text-xs font-semibold uppercase tracking-wide text-cou-text-muted"
              >
                SameSite mode
              </label>
              <select
                id="cookie-mode-select"
                value={cookieMode}
                onChange={(e) => setCookieMode(e.target.value as 'auto' | 'lax' | 'none')}
                className="min-h-[44px] w-full rounded-[4px] border border-cou-border bg-white px-3 text-sm text-cou-text-main md:min-h-[40px]"
              >
                <option value="auto">Auto (None+Secure on HTTPS, Lax on HTTP)</option>
                <option value="lax">Force SameSite=Lax</option>
                <option value="none">Force SameSite=None; Secure</option>
              </select>
            </div>

            <Button
              variant="primary"
              onClick={handleCookieTest}
              loading={cookieState.loading}
              className="w-full sm:w-auto"
            >
              Cookie test (POST then GET)
            </Button>

            {cookieState.loading && <LoadingState rows={2} label="Testing cookies" />}
            {cookieState.error && (
              <ErrorState message={cookieState.error} onRetry={handleCookieTest} />
            )}
            {cookieState.result !== null && (
              <pre className="overflow-x-auto rounded-[4px] border border-cou-border bg-cou-bg-page p-3 font-mono text-xs text-cou-text-main">
                {JSON.stringify(cookieState.result, null, 2)}
              </pre>
            )}
          </div>
        </Card>

        {/* 3. Persistence Test */}
        <Card banner="3. Persistence Test" className="md:col-span-2 lg:col-span-1">
          <div className="space-y-4">
            <p className="text-sm text-cou-text-muted">
              Writes and reads <code>server/data/_smoke.json</code>.
            </p>
            <Alert variant="info">
              Restart the dev server, then press Read again to confirm persistence.
            </Alert>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                onClick={handlePersistWriteThenRead}
                loading={persistState.loading}
              >
                Persistence test (write, then read)
              </Button>
              <Button
                variant="secondary"
                onClick={handlePersistWrite}
                disabled={persistState.loading}
              >
                Write
              </Button>
              <Button
                variant="secondary"
                onClick={handlePersistRead}
                disabled={persistState.loading}
              >
                Read
              </Button>
            </div>

            {persistState.loading && <LoadingState rows={2} label="Testing persistence" />}
            {persistState.error && (
              <ErrorState message={persistState.error} onRetry={handlePersistRead} />
            )}
            {persistState.result !== null && (
              <pre className="overflow-x-auto rounded-[4px] border border-cou-border bg-cou-bg-page p-3 font-mono text-xs text-cou-text-main">
                {JSON.stringify(persistState.result, null, 2)}
              </pre>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
