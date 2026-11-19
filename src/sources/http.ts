// Small fetch wrapper for job sources: identifies itself, times out, retries
// transient failures (429 / 5xx / network) with backoff.

const USER_AGENT = "Mozilla/5.0 (compatible; JobGiant/1.0; personal job search)";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

export interface GetOptions {
  timeoutMs?: number;
  retries?: number;
}

const MAX_WAIT_MS = 60_000;

async function request(url: string, init: { method?: string; body?: string; headers?: Record<string, string> }, { timeoutMs = 45_000, retries = 2 }: GetOptions = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let waitMs = 1000 * 3 ** attempt;
    try {
      const res = await fetch(url, {
        method: init.method,
        body: init.body,
        headers: { "User-Agent": USER_AGENT, Accept: "application/json, application/xml;q=0.9, */*;q=0.8", ...init.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return res;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= retries) throw new HttpError(res.status, url);
      // "Too many requests": wait as long as the site asks, when it says.
      const after = Number(res.headers.get("retry-after"));
      if (Number.isFinite(after) && after > 0) waitMs = after * 1000;
    } catch (err) {
      if (err instanceof HttpError || attempt >= retries) throw err;
    }
    await new Promise((r) => setTimeout(r, Math.min(waitMs, MAX_WAIT_MS)));
  }
}

const get = (url: string, opts?: GetOptions) => request(url, {}, opts);

export async function getJson<T>(url: string, opts?: GetOptions): Promise<T> {
  return (await get(url, opts)).json() as Promise<T>;
}

export async function postJson<T>(url: string, body: unknown, opts?: GetOptions): Promise<T> {
  const res = await request(url, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, opts);
  return res.json() as Promise<T>;
}

export async function getText(url: string, opts?: GetOptions): Promise<string> {
  return (await get(url, opts)).text();
}

/** Run `fn` over `items` with at most `limit` in flight; results keep input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
