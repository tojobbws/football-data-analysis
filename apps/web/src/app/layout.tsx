import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { IBM_Plex_Sans_Thai } from 'next/font/google';
import Link from 'next/link';
import { Analytics } from '@/components/analytics';
import { IconShield, Logo } from '@/components/icons';
import { LiveProvider } from '@/components/live-provider';
import { SiteNav } from '@/components/site-nav';
import { webEnv } from '@/lib/env';
import { tickerMatches } from '@/lib/queries';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, siteUrl } from '@/lib/site';
import { shortDayTH, thaiDate, timeTH } from '@/lib/time';
import './globals.css';

const thai = IBM_Plex_Sans_Thai({ subsets: ['thai', 'latin'], weight: ['400', '500', '600', '700'], variable: '--font-thai', display: 'swap' });

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(await siteUrl()),
    applicationName: SITE_NAME,
    title: { default: `${SITE_NAME} — ${SITE_TAGLINE}`, template: `%s | ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    openGraph: { siteName: SITE_NAME, locale: 'th_TH', type: 'website' },
    twitter: { card: 'summary_large_image' },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover', // lets the bottom tab bar pad for the home indicator
  themeColor: '#ffffff', // the site chrome is white (light only: the site has no dark theme)
  colorScheme: 'light', // keeps native date fields and scrollbars light on phones set to dark mode
};

const footerLinks = [
  { href: '/today', label: 'วิเคราะห์บอลวันนี้' },
  { href: '/matches', label: 'โปรแกรมและผลบอล' },
  { href: '/analysis', label: 'บทวิเคราะห์' },
  { href: '/performance', label: 'ผลงานการวิเคราะห์' },
];

export default async function RootLayout({ children }: { children: ReactNode }) {
  const ticker = await tickerMatches();
  const { gaId } = webEnv();
  const tickerLabel = ticker.day === thaiDate() ? 'วันนี้' : ticker.day ? shortDayTH(`${ticker.day}T12:00:00+07:00`) : '';
  const tickerRows = ticker.matches.map((m) => ({ ...m, clock: timeTH(m.kickoff_at) }));
  return (
    <html lang="th" className={thai.variable}>
      <body className="min-h-svh pb-[calc(var(--spacing-tabbar)+env(safe-area-inset-bottom))] font-sans antialiased md:pb-0">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-[var(--color-ink)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
        >
          ข้ามไปยังเนื้อหา
        </a>
        <LiveProvider>
          <SiteNav ticker={tickerRows} tickerLabel={tickerLabel} />
          <div id="main-content" tabIndex={-1} className="outline-none">
            {children}
          </div>
        </LiveProvider>
        <footer className="on-dark mt-12 bg-[var(--color-ink)] text-slate-300">
          <div className="mx-auto grid max-w-5xl gap-6 px-4 py-10 text-sm sm:grid-cols-[1fr_auto]">
            <div className="space-y-3">
              <Link href="/" className="inline-flex items-center gap-2 font-bold text-white">
                <Logo size={28} />
                {SITE_NAME}
              </Link>
              <p className="flex max-w-xl gap-2 text-xs leading-relaxed">
                <IconShield size={16} className="mt-0.5 shrink-0 text-[var(--color-pitch-bright)]" />
                ทุกบทวิเคราะห์ถูกบันทึกก่อนเตะ แก้ไขหรือลบไม่ได้ และแสดงผลทั้งที่ถูกและผิด
              </p>
              <p className="max-w-xl text-xs leading-relaxed text-slate-400">
                บทวิเคราะห์จัดทำขึ้นเพื่อข้อมูลและความบันเทิง ไม่ใช่คำแนะนำในการเล่นพนัน และไม่มีโมเดลใดรับประกันผลการแข่งขันได้
              </p>
              <p className="flex gap-4 text-xs text-slate-400">
                <Link href="/privacy" className="inline-flex min-h-11 items-center hover:text-white sm:min-h-0">นโยบายความเป็นส่วนตัว</Link>
                <Link href="/terms" className="inline-flex min-h-11 items-center hover:text-white sm:min-h-0">ข้อกำหนดการใช้งาน</Link>
              </p>
            </div>
            <nav aria-label="ลิงก์ท้ายเว็บ">
              <ul className="flex flex-wrap gap-x-5 gap-y-1 sm:flex-col">
                {footerLinks.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="inline-flex min-h-11 items-center hover:text-white sm:min-h-0">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </footer>
        {gaId && <Analytics id={gaId} />}
      </body>
    </html>
  );
}
