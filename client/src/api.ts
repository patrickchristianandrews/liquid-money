let csrfToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export const IS_STATIC_PWA = import.meta.env.VITE_STATIC_PWA === 'true';

export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (IS_STATIC_PWA) {
    const { localApiDispatch } = await import('./local/localRouter');
    try {
      return await localApiDispatch<T>(path, options);
    } catch (err) {
      const e = err as Error & { locked?: boolean };
      if (e.locked && onUnauthorized) {
        onUnauthorized();
      }
      throw e;
    }
  }

  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (options.method || 'GET').toUpperCase();
  if (csrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    headers.set('x-csrf-token', csrfToken);
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};

  if (res.status === 401 && data.locked && onUnauthorized) {
    onUnauthorized();
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function downloadTaxCsv(selectedTag?: string): Promise<void> {
  if (IS_STATIC_PWA) {
    const { generateBrowserTaxCsv } = await import('./local/localRouter');
    const csv = await generateBrowserTaxCsv(selectedTag || undefined);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `liquid-money-tax-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  const qs = selectedTag ? `?tag=${encodeURIComponent(selectedTag)}` : '';
  window.open(`/api/tax-report/csv${qs}`, '_blank');
}
