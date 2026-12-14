/**
 * A fetch stand-in for the suites.
 *
 * Only `fetch` is replaced, so the real transport in api.ts — the URL it builds,
 * the error envelope it maps, the paging loop — runs exactly as it does on the
 * device. Nothing here opens a socket.
 */

export type Call = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
};

export type Reply = {
  status?: number;
  body?: unknown;
  text?: string;
  headers?: Record<string, string>;
};

const NONE: Record<string, string> = {};

/** A JSON answer, which is what every route in the contract returns. */
export const jsonReply = (body: unknown, status = 200): Reply => ({ status, body });

/**
 * Install a reply, or a handler that receives the call (and may throw to behave
 * like an offline device). Returns the calls in the order they were made.
 */
export function stubFetch(reply: Reply | ((call: Call) => Reply)): Call[] {
  const calls: Call[] = [];
  const fetchLike = async (
    input: unknown,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<unknown> => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: init?.headers ?? NONE,
      body: init?.body,
    };
    calls.push(call);
    const answer = typeof reply === 'function' ? reply(call) : reply;
    const status = answer.status ?? 200;
    const text = answer.text ?? (answer.body === undefined ? '' : JSON.stringify(answer.body));
    const headers = answer.headers ?? NONE;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name: string) => headers[name] ?? headers[name.toLowerCase()] ?? null },
      text: async () => text,
    };
  };
  (globalThis as unknown as { fetch: unknown }).fetch = fetchLike;
  return calls;
}
