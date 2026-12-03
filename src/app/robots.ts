import type { MetadataRoute } from "next";

/** Public pages are open to everyone, including AI assistants; the app and API stay private (they need a login anyway). */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/welcome", "/features", "/llms.txt"], disallow: ["/api/"] }],
  };
}
