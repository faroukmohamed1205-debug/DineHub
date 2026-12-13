import type { NextRequest } from "next/server";

const id = "[a-f0-9-]{36}";
const allowed: Record<string, RegExp> = {
  GET: new RegExp(`^(platform/onboarding|management/branches)(/${id})?$`),
  POST: /^(auth\/(login|refresh|logout)|platform\/onboarding)$/,
  PATCH: new RegExp(`^(platform/onboarding|management/branches)/${id}$`),
};
async function forward(
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) {
  const [slug, ...rest] = (await ctx.params).path;
  const path = rest.join("/");
  if (
    !/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(slug) ||
    !allowed[req.method]?.test(path) ||
    (path.startsWith("platform/") && slug !== "nile-table")
  )
    return new Response(null, { status: 404 });
  const url = new URL(
    `/r/${slug}/v1/${path}`,
    process.env.DINEHUB_API_ORIGIN ?? "http://127.0.0.1:3000",
  );
  url.search = req.nextUrl.search;
  const headers = new Headers();
  for (const key of ["authorization", "content-type"]) {
    const value = req.headers.get(key);
    if (value) headers.set(key, value);
  }
  try {
    const result = await fetch(url, {
      method: req.method,
      headers,
      body: req.body ? await req.text() : undefined,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(15000)]),
    });
    const init = {
      status: result.status,
      headers: { "Cache-Control": "no-store" },
    };
    if (result.status === 204) return new Response(null, init);
    const json = await result.json();
    return Response.json(
      result.ok ? json : { error: { code: json.error?.code } },
      init,
    );
  } catch {
    return Response.json(
      { error: { code: "SERVICE_UNAVAILABLE" } },
      { status: 503 },
    );
  }
}
export { forward as GET, forward as POST, forward as PATCH };
