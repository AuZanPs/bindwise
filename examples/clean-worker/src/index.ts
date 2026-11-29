export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (
      url.pathname === "/admin" &&
      request.headers.get("authorization") !== `Bearer ${env.ADMIN_TOKEN}`
    ) {
      return new Response("Unauthorized", { status: 401 });
    }
    const target = await env.LINKS.get(url.pathname.slice(1));
    return target ? Response.redirect(target, 302) : Response.redirect(env.SITE_URL, 302);
  },
};
