/**
 * lib/video/directorsWorkflow/runner.ts — render an approved storyboard scene by scene (Phase 8.3, PR C).
 *
 * Each scene is ONE direct clip, started and charged on its own through POST /api/video/director-workflow/scene (the
 * single-clip charge path), then polled on GET /api/genjutsu/status, which refunds a failed render by its signed charge
 * token. So the user pays only for delivered scenes (GG 2026-11-14 10:38Z decision 3).
 *
 * ORDER:
 *   • A scene that CONTINUES from the previous one ('previous') waits for that scene's finished clip: its last frame is
 *     this scene's first frame (lib/video/lastFrame on the server).
 *   • Independent scenes ('none' / 'photo') render in parallel, at most `concurrency` (2) at a time.
 *   • A scene whose previous scene failed is BLOCKED: it is never started, so it is never charged. Re-render the failed
 *     scene and the blocked one follows (rerun with `only`).
 *
 * PARTIAL FAILURES (Phase 8.28 — "scene 3 times out, scenes 1 and 2 are done"):
 *   • A start refused for a BILLING reason (no credits, ledger down, price changed) HALTS the run: no further scene is
 *     started, the waiting ones read `blocked` / `run_halted`. Before, every remaining scene tried in turn and failed the
 *     same way. Delivered scenes keep their clips; "render the rest" (pendingScenes) picks up only what is missing.
 *   • A scene this browser stopped polling (`poll_timeout`, or a page closed mid-render and reopened) keeps its job id. A
 *     re-render of it RESUMES that job (`resume`: poll only, nothing charged) instead of starting — and paying for — a
 *     second render. The status route answers for the old job: delivered, or failed and refunded.
 *   • A start whose answer never came (`start_unknown`) may have been charged; it is never retried on its own.
 *
 * Network-free: `start`, `poll` and `wait` are injected (the browser passes fetch-backed ones, tests pass fakes).
 */
import type { DwProject, DwScene } from './types';

export type DwSceneRunState = 'waiting' | 'starting' | 'rendering' | 'done' | 'failed' | 'blocked';

export interface DwSceneRun {
  sceneId: string;
  state: DwSceneRunState;
  jobId?: string;
  videoUrl?: string;
  credits?: number;
  error?: string;
  refunded?: boolean;
  /** For `run_halted`: the start error that halted the run (e.g. `insufficient_credits`). */
  cause?: string;
}

export type DwRuns = Record<string, DwSceneRun>;

export type DwStartResult = { ok: true; jobId: string; credits: number } | { ok: false; error: string };
export type DwPollResult = { state: 'running' } | { state: 'ready'; videoUrl: string } | { state: 'failed'; error: string; refunded: boolean };

export interface DwRunDeps {
  /** Start (and charge) one scene. `previousClipUrl` is set only when the scene continues from the one before. */
  start: (scene: DwScene, previousClipUrl: string | null) => Promise<DwStartResult>;
  poll: (jobId: string) => Promise<DwPollResult>;
  wait: (ms: number) => Promise<void>;
  onUpdate?: (runs: DwRuns) => void;
  signal?: AbortSignal;
  /** GG 2026-11-14 plan: at most 2 scenes render at once. */
  concurrency?: number;
  pollMs?: number;
  /** A render still not answered after this many polls is given up on here (the status route refunds it server-side). */
  maxPolls?: number;
}

export const DW_RENDER_CONCURRENCY = 2;
const POLL_MS = 5_000;
const MAX_POLLS = 240; // 20 minutes at 5 s

/**
 * Start errors that will refuse every later scene the same way: the run stops starting scenes. (The scene route answers
 * these as 402 insufficient_credits, 503 billing_unavailable, 409 price_changed, 422 board_has_problems.)
 */
export const DW_HALT_ERRORS: ReadonlySet<string> = new Set(['insufficient_credits', 'billing_unavailable', 'price_changed', 'board_has_problems', '402', '503']);

/** A job this browser gave up on, or left mid-render: it may still deliver (or be refunded) server-side. */
export const isResumableRun = (r: DwSceneRun | undefined): boolean =>
  !!r?.jobId && (r.state === 'rendering' || (r.state === 'failed' && r.error === 'poll_timeout' && r.refunded !== true));

/** sceneId → job id for every run that can be picked up again without a new start (and a new charge). */
export function resumableJobs(runs: Readonly<DwRuns>): Record<string, string> {
  return Object.fromEntries(Object.values(runs).filter(isResumableRun).map((r) => [r.sceneId, r.jobId!]));
}

/** The scenes of the film that still have no clip, in film order — what "render the rest" runs. */
export function pendingScenes(project: DwProject, runs: Readonly<DwRuns>, prior: Readonly<Record<string, string>> = {}): string[] {
  return sorted(project).filter((s) => !(runs[s.id]?.state === 'done' && runs[s.id]?.videoUrl) && !prior[s.id]).map((s) => s.id);
}

const sorted = (p: DwProject): DwScene[] => [...p.scenes].sort((a, b) => a.order - b.order);

/** The scene a scene waits for, or null. */
export function sceneDependency(project: DwProject, scene: DwScene): string | null {
  if (scene.firstFrame !== 'previous') return null;
  return sorted(project).find((s) => s.order === scene.order - 1)?.id ?? null;
}

/**
 * Render the scenes of `project` (or only the ids in `only`). `prior` holds the clips already delivered from an earlier
 * run (sceneId → videoUrl): a re-render of scene 3 that continues from scene 2 reads scene 2's clip from there.
 */
export async function runFilm(
  project: DwProject,
  deps: DwRunDeps,
  only?: readonly string[],
  prior: Readonly<Record<string, string>> = {},
  /** sceneId → a job already started (and charged) for it: polled to its end, never started again. */
  resume: Readonly<Record<string, string>> = {},
): Promise<DwRuns> {
  const concurrency = Math.max(1, deps.concurrency ?? DW_RENDER_CONCURRENCY);
  const pollMs = deps.pollMs ?? POLL_MS;
  const maxPolls = deps.maxPolls ?? MAX_POLLS;
  const todo = sorted(project).filter((s) => !only || only.includes(s.id));
  const runs: DwRuns = Object.fromEntries(todo.map((s) => [s.id, { sceneId: s.id, state: 'waiting' as const }]));
  const emit = () => deps.onUpdate?.(Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, { ...v }])));
  const set = (id: string, patch: Partial<DwSceneRun>) => { runs[id] = { ...runs[id]!, ...patch }; emit(); };
  emit();

  /** The clip a scene starts from: from this run, or from an earlier one. undefined = not there yet; null = never. */
  const sourceClip = (dep: string): string | null | undefined => {
    const r = runs[dep];
    if (r) return r.state === 'done' ? r.videoUrl ?? null : r.state === 'failed' || r.state === 'blocked' ? null : undefined;
    return prior[dep] ?? null;
  };

  let halt: string | null = null;

  const renderOne = async (scene: DwScene, previousClipUrl: string | null): Promise<void> => {
    const resumeJob = resume[scene.id];
    let jobId: string;
    if (resumeJob) {
      // Already started (and charged) earlier: only its verdict is missing.
      set(scene.id, { state: 'rendering', jobId: resumeJob, error: undefined, refunded: undefined });
      jobId = resumeJob;
    } else {
      set(scene.id, { state: 'starting', error: undefined, refunded: undefined, jobId: undefined, videoUrl: undefined });
      let started: DwStartResult;
      try {
        started = await deps.start(scene, previousClipUrl);
      } catch {
        // No answer: the scene may have been started and charged. Never re-sent on its own.
        started = { ok: false, error: 'start_unknown' };
      }
      if (!started.ok) {
        if (DW_HALT_ERRORS.has(started.error)) halt ??= started.error;
        set(scene.id, { state: 'failed', error: started.error, refunded: false });
        return;
      }
      set(scene.id, { state: 'rendering', jobId: started.jobId, credits: started.credits });
      jobId = started.jobId;
    }
    for (let i = 0; i < maxPolls; i += 1) {
      await deps.wait(pollMs);
      let r: DwPollResult;
      try {
        r = await deps.poll(jobId);
      } catch {
        continue; // a dropped poll is retried; the render goes on server-side
      }
      if (r.state === 'ready') { set(scene.id, { state: 'done', videoUrl: r.videoUrl }); return; }
      if (r.state === 'failed') { set(scene.id, { state: 'failed', error: r.error, refunded: r.refunded }); return; }
    }
    // Given up HERE only: the job keeps its id, so a re-render resumes it rather than paying for a second one.
    set(scene.id, { state: 'failed', error: 'poll_timeout', refunded: false });
  };

  const active = new Map<string, Promise<void>>();
  for (;;) {
    // A scene whose source clip will never come is blocked, so nothing is charged for it.
    for (const s of todo) {
      if (runs[s.id]!.state !== 'waiting' || resume[s.id]) continue;
      const dep = sceneDependency(project, s);
      if (dep && sourceClip(dep) === null) set(s.id, { state: 'blocked', error: 'previous_scene_missing' });
      else if (halt) set(s.id, { state: 'blocked', error: 'run_halted', cause: halt });
    }
    if (!deps.signal?.aborted) {
      for (const s of todo) {
        if (active.size >= concurrency) break;
        if (runs[s.id]!.state !== 'waiting') continue;
        // A resumed job is already rendering from whatever frame it started with: it waits for nothing.
        const dep = resume[s.id] ? null : sceneDependency(project, s);
        const from = dep ? sourceClip(dep) : null;
        if (dep && !from) continue; // still waiting for the scene before it
        const p = renderOne(s, from ?? null).finally(() => active.delete(s.id));
        active.set(s.id, p);
      }
    }
    if (active.size === 0) break;
    await Promise.race(active.values());
  }
  return runs;
}

/** The delivered clips in film order, or null while any scene is not delivered (the final cut needs them all: PR D). */
export function deliveredClips(project: DwProject, runs: Readonly<DwRuns>, prior: Readonly<Record<string, string>> = {}): string[] | null {
  const out: string[] = [];
  for (const s of sorted(project)) {
    const url = runs[s.id]?.state === 'done' ? runs[s.id]!.videoUrl : prior[s.id];
    if (!url) return null;
    out.push(url);
  }
  return out;
}
