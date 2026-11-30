/**
 * lib/video/directorsWorkflow/filmStore.ts — keep an approved film's run across a closed panel or a reload (Phase 8.28).
 *
 * THE GAP. The run lived only in React state. Close the Director panel (or reload, or lose the tab on a phone) while
 * scene 3 renders and scenes 1-2 are done, and the board came back empty: the delivered clips were no longer on the board
 * (only in the Library), the rendering scene's job id was gone, and the only way to a final cut was to approve — and pay
 * for — the whole film again.
 *
 * Now the approved board and every scene's run are saved in this browser after each update, and read back when the
 * panel opens: delivered scenes keep their clips, a scene that was rendering is polled again by its job id (nothing is
 * charged), and "render the rest" starts only what is missing. Nothing here talks to the server or the ledger.
 *
 * Kept for 6 days: a delivered clip's signed link lives 7 (WEEK_SEC on the status route), so a film is never restored
 * with links that no longer play. One film per browser (the latest approved). Storage is injected and every access is
 * guarded: a private window, blocked storage or a damaged entry reads as "nothing saved".
 */
import type { DwProject } from './types';
import type { DwRuns, DwSceneRun, DwSceneRunState } from './runner';

export const DW_FILM_STORE_KEY = 'myavatar:dw-film:v1';
export const DW_FILM_TTL_MS = 6 * 24 * 60 * 60_000;

export interface DwSavedFilm {
  v: 1;
  savedAt: number;
  project: DwProject;
  runs: DwRuns;
}

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const STATES: ReadonlySet<DwSceneRunState> = new Set(['waiting', 'starting', 'rendering', 'done', 'failed', 'blocked']);

function cleanRun(sceneId: string, raw: unknown): DwSceneRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!STATES.has(r.state as DwSceneRunState)) return null;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length <= 4_000 ? v : undefined);
  const run: DwSceneRun = { sceneId, state: r.state as DwSceneRunState };
  const jobId = str(r.jobId); if (jobId) run.jobId = jobId;
  const videoUrl = str(r.videoUrl); if (videoUrl && /^https:\/\//i.test(videoUrl)) run.videoUrl = videoUrl;
  const error = str(r.error); if (error) run.error = error;
  const cause = str(r.cause); if (cause) run.cause = cause;
  if (typeof r.credits === 'number' && Number.isFinite(r.credits)) run.credits = r.credits;
  if (typeof r.refunded === 'boolean') run.refunded = r.refunded;
  // A delivered scene without a playable link is not delivered.
  if (run.state === 'done' && !run.videoUrl) return null;
  return run;
}

/**
 * What a reopened panel should show. A scene that was `starting` when the page went away has no job id: its start may or
 * may not have been charged, so it reads `failed` / `start_unknown` (check the Library before re-rendering), never a
 * silent second start. A `waiting` scene was never started and goes back to nothing (render the rest picks it up).
 */
export function restoredRuns(runs: Readonly<DwRuns>): DwRuns {
  const out: DwRuns = {};
  for (const r of Object.values(runs)) {
    if (r.state === 'waiting') continue;
    if (r.state === 'starting' && !r.jobId) { out[r.sceneId] = { sceneId: r.sceneId, state: 'failed', error: 'start_unknown', refunded: false }; continue; }
    if (r.state === 'starting') { out[r.sceneId] = { ...r, state: 'rendering' }; continue; }
    out[r.sceneId] = { ...r };
  }
  return out;
}

export function loadFilm(storage: KV | null | undefined, now: number = Date.now()): DwSavedFilm | null {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(DW_FILM_STORE_KEY) ?? null;
  } catch {
    return null;
  }
  if (!raw || raw.length > 2_000_000) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const f = parsed as Partial<DwSavedFilm> | null;
  if (!f || f.v !== 1 || typeof f.savedAt !== 'number' || now - f.savedAt > DW_FILM_TTL_MS || now < f.savedAt - 60_000) return null;
  const p = f.project as DwProject | undefined;
  if (!p || typeof p.id !== 'string' || !Array.isArray(p.scenes) || p.scenes.length === 0 || typeof p.version !== 'number') return null;
  const sceneIds = new Set(p.scenes.map((s) => s?.id).filter((id): id is string => typeof id === 'string'));
  if (sceneIds.size !== p.scenes.length) return null;
  const runs: DwRuns = {};
  for (const [id, r] of Object.entries(f.runs && typeof f.runs === 'object' ? f.runs : {})) {
    if (!sceneIds.has(id)) continue;
    const run = cleanRun(id, r);
    if (run) runs[id] = run;
  }
  return { v: 1, savedAt: f.savedAt, project: p, runs };
}

export function saveFilm(storage: KV | null | undefined, project: DwProject, runs: Readonly<DwRuns>, now: number = Date.now()): void {
  try {
    storage?.setItem(DW_FILM_STORE_KEY, JSON.stringify({ v: 1, savedAt: now, project, runs } satisfies DwSavedFilm));
  } catch {
    // Full or blocked storage: the run goes on, it just will not survive a reload.
  }
}

export function clearFilm(storage: KV | null | undefined): void {
  try {
    storage?.removeItem(DW_FILM_STORE_KEY);
  } catch {
    // nothing to do
  }
}

/** The browser's localStorage, or null where there is none (server render, blocked storage). */
export function browserFilmStorage(): KV | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}
