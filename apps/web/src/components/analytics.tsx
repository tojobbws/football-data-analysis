'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useEffect, useState } from 'react';

/**
 * Google Analytics 4 with Consent Mode v2 (owner 2026-12-21). Every storage type starts denied, so GA sets no
 * cookie and only sends cookieless pings until the reader taps ยอมรับ. The choice lives in localStorage; the
 * privacy page can clear it (CookieSettingsButton). /admin is never measured.
 * Banner clicks (ADR 0024) go to GA as banner_click; gtag holds them to the same consent state as page views.
 */
const CONSENT_KEY = 'analytics-consent';
const RESET_EVENT = 'analytics-consent-reset';
type Choice = 'granted' | 'denied';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

function readChoice(): Choice | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === 'granted' || v === 'denied' ? v : null;
  } catch {
    return null;
  }
}

function applyChoice(choice: Choice) {
  window.gtag?.('consent', 'update', { analytics_storage: choice });
}

export function Analytics({ id }: { id: string }) {
  const path = usePathname() ?? '/';
  const admin = path.startsWith('/admin');
  const [choice, setChoice] = useState<Choice | null | undefined>(undefined); // undefined = not read yet

  useEffect(() => {
    setChoice(readChoice());
    const reset = () => setChoice(null);
    window.addEventListener(RESET_EVENT, reset);
    return () => window.removeEventListener(RESET_EVENT, reset);
  }, []);

  // one listener for every banner link (BannerSlot marks them with data-banner-*)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[data-banner-id]');
      if (!(a instanceof HTMLElement) || (e.type === 'auxclick' && e.button !== 1)) return;
      window.gtag?.('event', 'banner_click', {
        banner_id: a.dataset.bannerId,
        banner_name: a.dataset.bannerName,
        banner_slot: a.dataset.bannerSlot,
        transport_type: 'beacon',
      });
    };
    document.addEventListener('click', onClick);
    document.addEventListener('auxclick', onClick); // middle-click opens the banner too
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('auxclick', onClick);
    };
  }, []);

  // gtag stays loaded after a client-side move into /admin; this flag stops it sending from there
  useEffect(() => {
    (window as unknown as Record<string, boolean>)[`ga-disable-${id}`] = admin;
  }, [admin, id]);

  const decide = (c: Choice) => {
    try {
      localStorage.setItem(CONSENT_KEY, c);
    } catch {
      // private mode: the choice lasts for this page only
    }
    applyChoice(c);
    setChoice(c);
  };

  return (
    <>
      <Script id="ga-consent" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'});
try{if(localStorage.getItem('${CONSENT_KEY}')==='granted')gtag('consent','update',{analytics_storage:'granted'});}catch(e){}
window['ga-disable-${id}']=location.pathname.indexOf('/admin')===0;
gtag('js',new Date());gtag('config','${id}');`}
      </Script>
      <Script id="ga-lib" src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />
      {choice === null && !admin && (
        <div
          role="region"
          aria-label="การใช้คุกกี้"
          className="fixed inset-x-3 bottom-[calc(var(--spacing-tabbar)+env(safe-area-inset-bottom)+0.75rem)] z-40 mx-auto max-w-xl rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-lg md:bottom-4"
        >
          <p className="leading-relaxed text-slate-700">
            ขอใช้คุกกี้ Google Analytics นับยอดผู้อ่าน เพื่อปรับปรุงบทวิเคราะห์ ไม่ได้ใช้ยิงโฆษณา{' '}
            <Link href="/privacy" className="font-medium text-[var(--color-pitch)] underline underline-offset-2">
              อ่านเพิ่มเติม
            </Link>
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => decide('denied')}
              className="min-h-11 rounded-lg border border-slate-300 px-4 font-medium text-slate-700 hover:bg-slate-50"
            >
              ไม่ยอมรับ
            </button>
            <button
              type="button"
              onClick={() => decide('granted')}
              className="min-h-11 rounded-lg bg-[var(--color-ink)] px-4 font-semibold text-white hover:bg-[var(--color-ink-2)]"
            >
              ยอมรับ
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** On /privacy: forget the choice so the banner asks again (and stop cookies until the reader answers). */
export function CookieSettingsButton({ className = '' }: { className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        try {
          localStorage.removeItem(CONSENT_KEY);
        } catch {
          // nothing stored
        }
        applyChoice('denied');
        window.dispatchEvent(new Event(RESET_EVENT));
      }}
    >
      เปลี่ยนการตั้งค่าคุกกี้
    </button>
  );
}
