import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: SITE, lastModified: now, changeFrequency: "hourly", priority: 1 },
    { url: `${SITE}/agents`, lastModified: now, changeFrequency: "hourly", priority: 0.8 },
    { url: `${SITE}/create`, lastModified: now, changeFrequency: "weekly", priority: 0.7 },
  ];
}
