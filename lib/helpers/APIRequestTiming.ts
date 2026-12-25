import type { APIResponse } from '@playwright/test';

// HTTP budgets are independent of the 10-second browser action budget.
export const API_REQUEST_TIMEOUT_MS = 30_000;
export const API_RECALCULATION_TIMEOUT_MS = 60_000;

export async function timedApiRequest(
  method: string,
  url: string,
  timeoutMs: number,
  send: () => Promise<APIResponse>,
): Promise<{ response: APIResponse; durationMs: number }> {
  const started = Date.now();
  const route = new URL(url, 'https://api.invalid').pathname;
  let status: number | undefined;
  try {
    const response = await send();
    status = response.status();
    return { response, durationMs: Date.now() - started };
  } finally {
    const durationMs = Date.now() - started;
    if (status === undefined || status >= 500 || durationMs >= 10_000) {
      // Never include query strings, headers, bodies or raw transport errors.
      console.log('[API timing] ' + JSON.stringify({ method, route, status, durationMs, timeoutMs }));
    }
  }
}
