import 'server-only';
import type { YtPrivacy } from './social';

/**
 * YouTube Data API v3 for /admin/social (YouTube Shorts). The channel owner signed in once with
 * scripts/youtube-setup.ts; the Worker keeps only the refresh token (secret YT_REFRESH_TOKEN) and trades it for a
 * one-hour access token per request, so no token reaches the browser.
 *
 * YouTube cannot fetch a film by URL the way Meta does, so the Worker carries it: ytStart opens a resumable upload
 * session, then each /finish poll moves one YT_CHUNK range from the private R2 bucket into it (ytSend).
 * A vertical or square video up to 3 minutes is shown as a Short; nothing else marks it.
 *
 * An API project YouTube has not audited gets every upload locked private (YouTube API Services audit), whatever
 * privacyStatus asks for; ytState reports the privacy YouTube actually gave.
 */

export interface YouTubeEnv {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export class YouTubeError extends Error {}

type GoogleJson = { error?: { message?: string; errors?: Array<{ reason?: string }> } | string; error_description?: string };
const googleError = (what: string, status: number, json: GoogleJson) => {
  const e = json.error;
  const text = typeof e === 'string' ? `${e}${json.error_description ? `: ${json.error_description}` : ''}` : `${e?.message ?? 'unknown error'}${e?.errors?.[0]?.reason ? ` (${e.errors[0].reason})` : ''}`;
  return new YouTubeError(`YouTube ${what} ${status}: ${text}`);
};

/** A one-hour access token from the stored refresh token. */
export async function accessToken(env: YouTubeEnv): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: env.clientId, client_secret: env.clientSecret, refresh_token: env.refreshToken }),
  });
  const json = (await res.json().catch(() => ({}))) as GoogleJson & { access_token?: string };
  if (!res.ok || !json.access_token) {
    const err = googleError('token', res.status, json);
    if (typeof json.error === 'string' && json.error === 'invalid_grant') err.message += ' — refresh token หมดอายุหรือถูกถอนสิทธิ์ รัน scripts/youtube-setup.ts ใหม่';
    throw err;
  }
  return json.access_token;
}

export interface ShortMeta {
  title: string;
  description: string;
  privacy: YtPrivacy;
}

/**
 * Bytes sent per request (a multiple of 256 KiB, as YouTube asks). One 55 MB film in one PUT used to hang the
 * request (2026-12-18/20: the session opened, the bytes never all arrived, the row stayed PUBLISHING with no id and
 * the video sat "processing" on the channel), so each /finish poll now sends one chunk and returns.
 */
export const YT_CHUNK = 8 * 1024 * 1024;

/** Opens a resumable upload session; YouTube creates the video entry now. Returns the session URL. */
export async function ytStart(env: YouTubeEnv, bytes: number, meta: ShortMeta): Promise<string> {
  const token = await accessToken(env);
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=UTF-8',
      'x-upload-content-length': String(bytes),
      'x-upload-content-type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: { title: meta.title, description: meta.description, categoryId: '17', defaultLanguage: 'th', defaultAudioLanguage: 'th' }, // 17 = Sports
      status: { privacyStatus: meta.privacy, selfDeclaredMadeForKids: false, embeddable: true },
    }),
  });
  if (!init.ok) throw googleError('upload start', init.status, (await init.json().catch(() => ({}))) as GoogleJson);
  const session = init.headers.get('location');
  if (!session?.startsWith('https://www.googleapis.com/upload/youtube/')) throw new YouTubeError('YouTube did not open an upload session');
  return session;
}

/** Where a resumable upload stands: finished (the video id), still taking bytes (the next byte it wants), or a
 * hiccup worth retrying on the next poll (5xx / network: YouTube's own advice is to ask the offset and resume). */
export type YtStep = { done: true; id: string } | { done: false; offset: number } | { done: false; retry: string };

async function step(res: Response, what: string): Promise<YtStep> {
  if (res.status === 200 || res.status === 201) {
    const json = (await res.json().catch(() => ({}))) as GoogleJson & { id?: string };
    if (!json.id) throw googleError(what, res.status, json);
    return { done: true, id: json.id };
  }
  if (res.status === 308) {
    // "Range: bytes=0-N" = bytes 0..N stored; no header = nothing stored yet
    const m = /bytes=0-(\d+)/.exec(res.headers.get('range') ?? '');
    return { done: false, offset: m ? Number(m[1]) + 1 : 0 };
  }
  if (res.status >= 500) return { done: false, retry: `YouTube ${what} ${res.status}` };
  if (res.status === 404 || res.status === 410) throw new YouTubeError(`YouTube ${what} ${res.status}: upload session หมดอายุ ลองโพสต์ใหม่`);
  throw googleError(what, res.status, (await res.json().catch(() => ({}))) as GoogleJson);
}

/**
 * One request's share of the upload: ask YouTube how many bytes it holds, then send the next chunk (at most
 * YT_CHUNK) from the presigned R2 GET link `fileUrl`. Asking first makes a repeated or cut-off poll harmless.
 */
export async function ytSend(env: YouTubeEnv, session: string, fileUrl: string, bytes: number): Promise<YtStep> {
  const token = await accessToken(env);
  const auth = { authorization: `Bearer ${token}` };
  let at: YtStep;
  try {
    at = await step(await fetch(session, { method: 'PUT', headers: { ...auth, 'content-length': '0', 'content-range': `bytes */${bytes}` } }), 'status');
  } catch (e) {
    if (e instanceof YouTubeError) throw e;
    return { done: false, retry: `ถาม YouTube ไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (at.done || 'retry' in at) return at;
  const first = at.offset;
  const last = Math.min(first + YT_CHUNK, bytes) - 1;
  const part = await fetch(fileUrl, { headers: { range: `bytes=${first}-${last}` } });
  if (part.status !== 206 && !(part.status === 200 && first === 0 && last === bytes - 1)) throw new YouTubeError(`อ่านไฟล์จาก R2 ไม่ได้ (HTTP ${part.status})`);
  const body = await part.arrayBuffer();
  if (body.byteLength !== last - first + 1) throw new YouTubeError(`อ่านไฟล์จาก R2 ได้ไม่ครบ (${body.byteLength} จาก ${last - first + 1} ไบต์)`);
  try {
    return await step(
      await fetch(session, { method: 'PUT', headers: { ...auth, 'content-type': 'video/mp4', 'content-length': String(body.byteLength), 'content-range': `bytes ${first}-${last}/${bytes}` }, body }),
      'upload',
    );
  } catch (e) {
    if (e instanceof YouTubeError) throw e;
    return { done: false, retry: `ส่งไฟล์ให้ YouTube ไม่สำเร็จ: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export interface ShortState {
  state: 'processing' | 'published' | 'error';
  /** the privacy YouTube gave the video (private when the API project is not audited yet) */
  privacy: string | null;
  error?: string;
}

/** uploaded -> processed (live) | failed | rejected | deleted. */
export async function ytState(env: YouTubeEnv, videoId: string): Promise<ShortState> {
  const token = await accessToken(env);
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'status');
  url.searchParams.set('id', videoId);
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const json = (await res.json().catch(() => ({}))) as GoogleJson & {
    items?: Array<{ status?: { uploadStatus?: string; privacyStatus?: string; failureReason?: string; rejectionReason?: string } }>;
  };
  if (!res.ok) throw googleError('status', res.status, json);
  const s = json.items?.[0]?.status;
  if (!s) return { state: 'error', privacy: null, error: 'ไม่พบวิดีโอบน YouTube (ถูกลบไปแล้ว?)' };
  if (s.uploadStatus === 'processed') return { state: 'published', privacy: s.privacyStatus ?? null };
  if (s.uploadStatus === 'failed' || s.uploadStatus === 'rejected' || s.uploadStatus === 'deleted')
    return { state: 'error', privacy: s.privacyStatus ?? null, error: `YouTube ${s.uploadStatus}: ${s.failureReason ?? s.rejectionReason ?? ''}`.trim() };
  return { state: 'processing', privacy: s.privacyStatus ?? null };
}

export const shortUrl = (videoId: string) => `https://www.youtube.com/shorts/${videoId}`;
