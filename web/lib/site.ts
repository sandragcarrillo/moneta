/** Public origin of the web app, for metadata, robots and the sitemap. */
export const SITE = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://moneta-agents.vercel.app").replace(/\/$/, "");
