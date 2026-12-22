import type { Metadata } from 'next';
import { ScrollTopOnEnter } from '@/components/scroll-top-on-enter';
import { BandEmpty, BandTitle, DateStrip, ScoreboardBand, ScoreboardList } from '@/components/scoreboard';
import { finishedWatch } from '@/components/featured-picks';
import { byLeagueThenKickoff } from '@/lib/popularity';
import { featuredRanks, liveMatches, matchesOnFootballDay, popularityRegistry } from '@/lib/queries';
import { addDaysStr, dayTH, footballDayRange, isValidDate, thaiDate } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'ผลบอล โปรแกรมบอล และบทวิเคราะห์รายวัน',
  description: 'ผลบอลและโปรแกรมแข่งฟุตบอลรายวัน เลือกดูตามวันที่ พร้อม 🧭 เข็มทิศเกม',
  alternates: { canonical: '/matches' },
};

/** Results and fixtures by day — the dark scoreboard on its own page. */
export default async function MatchesPage({ searchParams }: { searchParams: Promise<{ date?: string; live?: string }> }) {
  const q = await searchParams;
  // the calendar day (owner, 2026-12-22): at 09:52 on the 22nd the page opens on the 22nd, not on last night's
  // football day; each tab still lists 10:00 → 10:00 plus its own 00:00-10:00 kick-offs (withPreDawn)
  const today = thaiDate();
  const liveView = q.live === '1';
  const date = liveView ? null : isValidDate(q.date) ? q.date : today;
  const [shown, live, ranks, prevRanks, registry] = await Promise.all([
    date ? matchesOnFootballDay(date, { withPreDawn: true }) : liveMatches(),
    liveMatches(),
    date ? featuredRanks(date) : Promise.resolve(new Map<number, number>()),
    date ? featuredRanks(addDaysStr(date, -1)) : Promise.resolve(new Map<number, number>()),
    popularityRegistry(),
  ]);
  // league by league: PL, La Liga, Bundesliga, Serie A, Ligue 1 first, then the rest by importance; kickoff order inside a league
  const matches = byLeagueThenKickoff(shown, registry);
  // finished คู่น่าจับตา keep their gold frame and show ถูก/ผิด
  // the day's own 00:00-10:00 kick-offs belong to the previous football day: they keep that day's gold frames
  const dayFrom = date ? Date.parse(footballDayRange(date).from) : 0;
  const preDawn = matches.filter((m) => Date.parse(m.kickoff_at) < dayFrom);
  const watch = new Set([...finishedWatch(matches.filter((m) => !preDawn.includes(m)), ranks), ...finishedWatch(preDawn, prevRanks)]);
  const title = liveView ? 'กำลังแข่งขัน' : date === today ? 'แมตช์วันนี้' : date! < today ? 'ผลการแข่งขัน' : 'โปรแกรมแข่ง';

  return (
    <main className="min-h-[70vh] bg-white">
      <ScrollTopOnEnter />
      <ScoreboardBand>
        <DateStrip base="/matches" selected={date} today={today} liveCount={live.length} />
        <h1 className="sr-only">
          ผลบอล โปรแกรมบอล {liveView ? 'ที่กำลังแข่งขัน' : dayTH(`${date}T12:00:00+07:00`)}
        </h1>
        <BandTitle title={title} sub={liveView ? 'อัปเดตสด' : `${dayTH(`${date}T12:00:00+07:00`)} · ${matches.length} คู่`} />
        {matches.length ? (
          <ScoreboardList matches={matches} date={date} watch={watch} />
        ) : (
          <BandEmpty>{liveView ? 'ตอนนี้ไม่มีคู่ที่กำลังแข่งในลีกที่ติดตาม' : 'ไม่มีแมตช์ในวันนี้ในลีกที่ติดตาม — ลองเลือกวันอื่นจากแถบด้านบน'}</BandEmpty>
        )}
      </ScoreboardBand>
    </main>
  );
}
