import type { MetadataRoute } from "next";
import { SITE_URL } from "./lib/seoConfig";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/login",
          "/panel",
          "/Panel_Client",
          "/xml-pipeline",
          "/cet-ai-engine",
          "/svx_agent_profile",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
