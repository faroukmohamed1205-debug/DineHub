import { NextRequest } from "next/server";
import type { Order, Page } from "../../../../lib/api";

const uuid = "[0-9a-fA-F-]{36}";
const platformLabels = new Set(["www", "app", "api", "admin", "static", "cdn", "localhost", "test", "127", "0"]);
const routes: Record<string, RegExp[]> = {
  GET: [
    /^auth\/me$/,
    /^management\/branches$/,
    /^theme$/,
    /^restaurants$/,
    new RegExp(`^restaurants/${uuid}/branches$`),
    new RegExp(`^branches/${uuid}/(availability|menu|kitchen/orders|tables|service-hours)$`),
    /^reservations$/,
    /^transfers$/,
    new RegExp(`^reservations/${uuid}/orders$`),
    new RegExp(`^orders/${uuid}$`),
    new RegExp(`^management/branches(?:/${uuid}(?:/(staff|menu|tables))?)?$`),
    new RegExp(`^branches/${uuid}/categories$`),
    new RegExp(`^menu/${uuid}/items/${uuid}$`),
    /^dashboard$/,
    /^dashboard\/\d{4}-\d{2}-\d{2}$/,
    new RegExp(`^transfers/${uuid}/receipt$`),
  ],
  POST: [
    /^auth\/(login|refresh|logout)$/,
    /^(activation|staff\/accept)$/,
    /^sessions$/,
    /^reservations\/walk-in$/,
    new RegExp(`^transfers/${uuid}/(confirm|reject)$`),
    new RegExp(`^reservations/${uuid}/(payments|no-show|extend|release)$`),
    /^management\/branches$/,
    new RegExp(`^tables/${uuid}/move$`),
  ],
  PUT: [
    new RegExp(`^menu/${uuid}/(items/${uuid}|categories/[a-z][a-z0-9-]{0,63})$`),
  ],
  PATCH: [
    new RegExp(`^management/branches/${uuid}$`),
    new RegExp(`^branches/${uuid}/service-hours$`),
    new RegExp(`^(reservations|orders)/${uuid}$`),
    new RegExp(`^orders/${uuid}/items/${uuid}$`),
  ],
  DELETE: [/^sessions\/current$/],
};

function projectOrder(order: Order): Order {
  return {
    id: order.id,
    reservationId: order.reservationId,
    status: order.status,
    releaseAt: order.releaseAt,
    preparationEtaAt: order.preparationEtaAt,
    items: order.items.map(({ lineId, menuItemId, name, nameAr, quantity, status, notes, lineTotalPiastres, selectedOptions }) => ({ lineId, menuItemId, name, nameAr, quantity, status, notes, lineTotalPiastres, selectedOptions })),
  };
}

async function forward(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const segments = (await params).path;
  const tenant = segments[0] === "r" ? segments[1] : undefined;
  if (tenant && !/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(tenant)) return new Response(null,{status:404});
  const path = segments.slice(tenant ? 2 : 0).join("/");
  const demoLogin = process.env.DEV_AUTH === "1" && request.method === "POST" && path === "dev/sessions";
  const demoDirectory = process.env.DEV_AUTH === "1" && !tenant && request.method === "GET" && path === "directory/restaurants";
  if (!demoDirectory && !demoLogin && !routes[request.method]?.some(route => route.test(path))) {
    return Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  }
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "idempotency-key"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = new URL(`/v1/${path}`, process.env.DINEHUB_API_ORIGIN ?? "http://127.0.0.1:3000");
  // On tenant subdomains, keep the upstream connection on the configured API
  // host while selecting the same tenant through its existing path prefix.
  const host = request.headers.get("host") ?? request.nextUrl.host;
  const hostname = host.split(":")[0].toLowerCase().replace(/\.$/, "");
  const slug = hostname.split(".")[0];
  if (tenant) upstream.pathname = `/r/${tenant}${upstream.pathname}`;
  else if (/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(hostname) && /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(slug) && !platformLabels.has(slug)) {
    upstream.pathname = `/r/${slug}${upstream.pathname}`;
  }
  upstream.search = request.nextUrl.search;
  const responseHeaders = { "Cache-Control": "no-store" };
  try {
    const response = await fetch(upstream, {
      method: request.method,
      headers,
      body: request.body ? await request.text() : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    });
    if (response.status === 204) return new Response(null, { status: 204, headers: responseHeaders });
    // Receipts are image bytes, not JSON, so they are passed through untouched.
    if (path.endsWith("/receipt")) {
      return new Response(response.body, {
        status: response.status,
        headers: { ...responseHeaders, "Content-Type": response.headers.get("content-type") ?? "application/octet-stream" },
      });
    }
    const data = await response.json();
    const orders = path.startsWith("orders/") || path.endsWith("/orders");
    let payload = data;
    if (!response.ok) payload = { error: { code: data.error?.code } };
    else if (orders) {
      payload = Array.isArray(data.items) && "nextCursor" in data
        ? { items: (data as Page<Order>).items.map(projectOrder), nextCursor: data.nextCursor }
        : projectOrder(data);
    }
    return Response.json(payload, { status: response.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: { code: "SERVICE_UNAVAILABLE" } }, { status: 503, headers: responseHeaders });
  }
}

export { forward as GET, forward as PUT, forward as POST, forward as PATCH, forward as DELETE };
