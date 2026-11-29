import { Buffer } from "node:buffer";

export { Cart } from "./cart";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cached = await env.CACHE.get(new URL(request.url).pathname);
    if (cached) return new Response(cached);
    const { results } = await env.DB.prepare("select * from orders limit 10").all();
    await env.ANALYTICS.writeDataPoint({ blobs: ["orders"] });
    return Response.json({
      results,
      host: env.API_HOST,
      sig: Buffer.from("ok").toString("base64"),
    });
  },
};
