import { featuresText } from "@/lib/merod-features";

/** /llms.txt: the whole product in plain text, for AI assistants reading the site. */
export function GET(req: Request) {
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return new Response(featuresText(`${proto}://${host}`), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
