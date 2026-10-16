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

interface GetOptions {
  timeoutMs?: number;
  retries?: number;
}

async function get(url: string, { timeoutMs = 45_000, retries = 2 }: GetOptions = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json, application/xml;q=0.9, */*;q=0.8" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return res;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= retries) throw new HttpError(res.status, url);
    } catch (err) {
      if (err instanceof HttpError || attempt >= retries) throw err;
    }
    await new Promise((r) => setTimeout(r, 1000 * 3 ** attempt));
  }
}

export async function getJson<T>(url: string, opts?: GetOptions): Promise<T> {
  return (await get(url, opts)).json() as Promise<T>;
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
