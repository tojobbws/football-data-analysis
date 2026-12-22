import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export interface WebEnv {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  /** league ids shown on the site (comma-separated) */
  leagues: number[];
  /** public origin, e.g. https://www.example.com (canonical URLs, sitemap); optional */
  SITE_URL: string;
  /** daily featured list on the site; FEATURED_LIST=off is the emergency switch (ADR 0006) */
  featuredList: boolean;
  /** GA4 measurement id (G-XXXXXXXXXX); empty = no Google Analytics and no consent banner */
  gaId: string;
}

/** Cloudflare bindings in production/preview, process.env in `next dev`. Server only. */
export function webEnv(): WebEnv {
  let src: Record<string, unknown> = process.env;
  try {
    src = { ...process.env, ...(getCloudflareContext().env as unknown as Record<string, unknown>) };
  } catch {
    // not running inside the Cloudflare runtime
  }
  const url = String(src.SUPABASE_URL ?? '');
  const key = String(src.SUPABASE_ANON_KEY ?? '');
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY must be set (see apps/web/.env.local.example)');
  const leagues = String(src.WEB_LEAGUES ?? '39,140,135,78,61,296,5,2,3,848,1129,40,88,94,144,203,179,119,218,207,103,113,292,98,253,262,128,307,188,71,48,143,536,36,7,45,137,81,66,233')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter(Number.isInteger);
  return { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, leagues, SITE_URL: String(src.SITE_URL ?? ''), featuredList: String(src.FEATURED_LIST ?? 'on').toLowerCase() !== 'off', gaId: gaId(src.GA_MEASUREMENT_ID) };
}

/** only a well-formed id reaches the page (it is written into an inline script) */
function gaId(raw: unknown): string {
  const id = String(raw ?? '').trim().toUpperCase();
  return /^G-[A-Z0-9]{4,20}$/.test(id) ? id : '';
}
