import { BANNER_IMAGES, WIDE_MIN_SCREEN, type Banner, type BannerSlot as Slot } from '@/lib/banners';

/**
 * One home-page banner (ADR 0024): the wide picture from 640 px up, the phone picture below, always labelled โฆษณา.
 * The link goes through /go/<id>, which counts the click and redirects. Nothing renders when the slot is empty.
 * The data-banner-* attributes let Analytics send the click to GA as banner_click (only after the reader consents).
 */
/** A slot's banners stacked (the top slot shows every banner that lists it); the first may load eagerly, the rest lazily. */
export function BannerSlot({ banners, slot, eager = false, className = '' }: { banners?: Banner[]; slot: Slot; eager?: boolean; className?: string }) {
  if (!banners?.length) return null;
  if (banners.length === 1) return <OneBanner banner={banners[0]!} slot={slot} eager={eager} className={className} />;
  return (
    <div className={`space-y-2 ${className}`}>
      {banners.map((b, i) => (
        <OneBanner key={b.id} banner={b} slot={slot} eager={eager && i === 0} />
      ))}
    </div>
  );
}

function OneBanner({ banner, slot, eager = false, className = '' }: { banner: Banner; slot: Slot; eager?: boolean; className?: string }) {
  const { wide, phone } = BANNER_IMAGES;
  return (
    <aside aria-label="โฆษณา" className={className}>
      <a
        href={`/go/${banner.id}`}
        target="_blank"
        rel="sponsored noopener"
        data-banner-id={banner.id}
        data-banner-name={banner.name}
        data-banner-slot={slot}
        className="group relative block overflow-hidden rounded-xl ring-1 ring-inset ring-slate-200/80">
        <picture>
          <source media={`(min-width: ${WIDE_MIN_SCREEN}px)`} srcSet={banner.imageWide} width={wide.width} height={wide.height} />
          {/* eslint-disable-next-line @next/next/no-img-element -- pictures on our own R2 domain; next/image adds nothing here */}
          <img
            src={banner.imagePhone}
            width={phone.width}
            height={phone.height}
            alt={banner.alt}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="block h-auto w-full transition-opacity group-hover:opacity-95"
          />
        </picture>
        <span className="pointer-events-none absolute right-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-medium leading-none text-white">โฆษณา</span>
      </a>
    </aside>
  );
}
