'use client';

/**
 * components/studio/director/DirectorStudio.tsx — the Director's Workflow with its run (Phase 8.3, PR C).
 *
 * The board (DirectorBoard) plans and edits for free. "Create film ✦N" asks the server once whether this exact version can
 * be rendered and whether the balance covers the whole film (…/approve, nothing charged), then the runner
 * (lib/video/directorsWorkflow/runner) starts each scene through …/scene — charged when it starts — and polls the shared
 * status route, which refunds a failed scene. Each card shows its own state and preview; a failed scene re-renders alone.
 * Once every scene is delivered, the final cut (FinalCutPanel, PR D) joins the clips, with an optional whole-film music bed.
 *
 * Phase 8.28 (partial failures): the approved film and its runs are kept in this browser (filmStore), so a closed panel
 * or a reload brings back the delivered clips and resumes a rendering scene by its job id (no new charge). A billing
 * refusal halts the run; "Render the remaining scenes" then starts only scenes with no clip, resuming any it lost track of.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { deliveredClips, isResumableRun, pendingScenes, quoteProject, resumableJobs, runFilm, type DwPollResult, type DwProject, type DwQuote, type DwRuns, type DwScene, type DwStartResult } from '@/lib/video/directorsWorkflow';
import { browserFilmStorage, clearFilm, loadFilm, restoredRuns, saveFilm } from '@/lib/video/directorsWorkflow/filmStore';
import { DirectorBoard } from './DirectorBoard';
import { FinalCutPanel } from './FinalCutPanel';

type Lang = string;
const tr = (locale: Lang, ka: string, en: string, ru: string): string => (locale === 'en' ? en : locale === 'ru' ? ru : ka);

const json = async (res: Response): Promise<Record<string, unknown>> => ((await res.json().catch(() => null)) as Record<string, unknown> | null) ?? {};

/** The browser side of the runner: the scene route and the shared status route. */
export function fetchRunDeps(project: DwProject, signal?: AbortSignal) {
  const quote = quoteProject(project);
  const start = async (scene: DwScene, previousClipUrl: string | null): Promise<DwStartResult> => {
    const res = await fetch('/api/video/director-workflow/scene', {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, signal,
      body: JSON.stringify({ project, sceneId: scene.id, expectedCredits: quote.scenes.find((s) => s.sceneId === scene.id)?.credits, previousClipUrl }),
    });
    const j = await json(res);
    return res.ok && typeof j.jobId === 'string' ? { ok: true, jobId: j.jobId, credits: Number(j.credits) || 0 } : { ok: false, error: String(j.error ?? res.status) };
  };
  const poll = async (jobId: string): Promise<DwPollResult> => {
    const res = await fetch(`/api/genjutsu/status?id=${encodeURIComponent(jobId)}`, { credentials: 'include', cache: 'no-store', signal });
    const j = await json(res);
    if (j.done === true && j.state === 'ready' && typeof j.videoUrl === 'string') return { state: 'ready', videoUrl: j.videoUrl };
    if (j.done === true && j.state === 'failed') return { state: 'failed', error: String(j.error ?? 'failed'), refunded: j.refunded === true };
    return { state: 'running' };
  };
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  return { start, poll, wait };
}

export function DirectorStudio({ locale, onClose, deps = fetchRunDeps, initial, storage = browserFilmStorage }: {
  locale: Lang;
  /** A board to reopen (tests). */
  initial?: DwProject;
  onClose: () => void;
  /** Tests inject a fake network. */
  deps?: typeof fetchRunDeps;
  /** Where the approved film is kept across a reload (tests inject a fake). */
  storage?: typeof browserFilmStorage;
}) {
  // A film approved earlier in this browser (and not older than 6 days) comes back with its clips and its runs.
  const [saved] = useState(() => (initial ? null : loadFilm(storage())));
  const [runs, setRuns] = useState<DwRuns>(() => (saved ? restoredRuns(saved.runs) : {}));
  const [running, setRunning] = useState(false);
  // Phase 8.24: the approve call (balance + price check) takes a moment before the film starts running. During that
  // gap "Create film" used to stay pressable, so a double tap started the same film twice (two renders, two charges).
  const [approving, setApproving] = useState(false);
  const approvingRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const approved = useRef<DwProject | null>(saved?.project ?? null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // Every run update is saved, so a reload never loses a paid scene's clip or job id.
  useEffect(() => {
    if (approved.current && Object.keys(runs).length > 0) saveFilm(storage(), approved.current, runs);
  }, [runs, storage]);

  const delivered = (r: DwRuns): Record<string, string> =>
    Object.fromEntries(Object.values(r).filter((x) => x.state === 'done' && x.videoUrl).map((x) => [x.sceneId, x.videoUrl!]));

  const go = useCallback(async (project: DwProject, only?: string[], resume: Record<string, string> = {}) => {
    const ac = new AbortController();
    abort.current = ac;
    setRunning(true);
    const prior = delivered(runs);
    try {
      await runFilm(project, { ...deps(project, ac.signal), signal: ac.signal, onUpdate: (r) => setRuns((old) => ({ ...old, ...r })) }, only, prior, resume);
    } finally {
      setRunning(false);
    }
  }, [deps, runs]);

  const onApprove = useCallback(async (project: DwProject, quote: DwQuote) => {
    if (approvingRef.current || running) return;
    approvingRef.current = true;
    setApproving(true);
    setNotice(null);
    let res: Response | null;
    let j: Record<string, unknown>;
    try {
      res = await fetch('/api/video/director-workflow/approve', {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, expectedCredits: quote.totalCredits }),
      }).catch(() => null);
      j = res ? await json(res) : {};
    } finally {
      approvingRef.current = false;
      setApproving(false);
    }
    if (!res?.ok) {
      setNotice(j.error === 'insufficient_credits'
        ? tr(locale, `ბალანსი არ კმარა: საჭიროა ✦${quote.totalCredits}.`, `Not enough credits: the film needs ✦${quote.totalCredits}.`, `Недостаточно кредитов: нужно ✦${quote.totalCredits}.`)
        : j.error === 'price_changed'
          ? tr(locale, 'ფასი შეიცვალა. გადახედე ბარათებს.', 'The price changed. Check the cards.', 'Цена изменилась. Проверьте карточки.')
          : tr(locale, 'ფილმი ვერ დაიწყო. სცადე თავიდან.', 'Could not start the film. Try again.', 'Не удалось начать фильм. Попробуйте снова.'));
      return;
    }
    approved.current = project;
    clearFilm(storage());
    setRuns({});
    await go(project);
  }, [go, locale, running, storage]);

  // A reopened film whose scenes were rendering picks them up again: polled by job id, nothing charged.
  const resumedOnce = useRef(false);
  useEffect(() => {
    if (resumedOnce.current || !saved) return;
    resumedOnce.current = true;
    const jobs = resumableJobs(restoredRuns(saved.runs));
    const live = Object.keys(jobs).filter((id) => restoredRuns(saved.runs)[id]?.state === 'rendering');
    if (live.length > 0) void go(saved.project, live, jobs);
  }, [go, saved]);

  const onRerun = useCallback((sceneId: string) => {
    const p = approved.current;
    if (!p || running) return;
    // The failed scene, and every scene after it that was waiting on it.
    const after = [...p.scenes].sort((a, b) => a.order - b.order);
    const from = after.findIndex((s) => s.id === sceneId);
    const ids = [sceneId];
    for (let i = from + 1; i < after.length && after[i]!.firstFrame === 'previous' && runs[after[i]!.id]?.state === 'blocked'; i += 1) ids.push(after[i]!.id);
    // A scene this browser stopped watching is resumed by its job id, not started (and paid for) a second time.
    void go(p, ids, isResumableRun(runs[sceneId]) ? { [sceneId]: runs[sceneId]!.jobId! } : {});
  }, [go, running, runs]);

  // Every scene with no clip yet: failed, blocked, halted or never started. Resumable jobs are polled, not restarted.
  const onRenderRest = useCallback(() => {
    const p = approved.current;
    if (!p || running) return;
    const ids = pendingScenes(p, runs);
    if (ids.length > 0) void go(p, ids, resumableJobs(runs));
  }, [go, running, runs]);

  // The final cut appears once every scene of the approved board has a clip (and nothing is rendering).
  const film = approved.current;
  const cutClips = film && !running && deliveredClips(film, runs)
    ? [...film.scenes].sort((a, b) => a.order - b.order).map((s) => ({ sceneId: s.id, url: runs[s.id]!.videoUrl! }))
    : null;

  const missing = film && !running && Object.keys(runs).length > 0 ? pendingScenes(film, runs) : [];
  const halted = Object.values(runs).find((r) => r.error === 'run_halted')?.cause;
  const restNotice = halted === 'insufficient_credits' || halted === '402'
    ? tr(locale, 'ბალანსი ამოიწურა. დაასრულებული სცენები შენახულია; შეავსე ბალანსი და გააგრძელე.', 'Credits ran out. Finished scenes are kept; top up and carry on.', 'Кредиты закончились. Готовые сцены сохранены; пополните баланс и продолжите.')
    : halted
      ? tr(locale, 'ფილმი შეჩერდა. დასრულებული სცენები შენახულია.', 'The film paused. Finished scenes are kept.', 'Фильм приостановлен. Готовые сцены сохранены.')
      : null;
  // The price of what "render the rest" will START: a resumed job was charged when it first started.
  const resumable = resumableJobs(runs);
  const restCredits = film ? quoteProject(film).scenes.filter((q) => missing.includes(q.sceneId) && !resumable[q.sceneId]).reduce((n, q) => n + q.credits, 0) : 0;
  const restPanel = missing.length > 0 ? (
    <div className="mt-3 rounded-2xl bg-app-elevated p-3" data-testid="dw-render-rest">
      {restNotice && <p className="mb-2 text-[12.5px] text-app-muted" role="status">{restNotice}</p>}
      <button type="button" className="min-h-[44px] w-full rounded-full bg-app-accent px-4 text-[13px] font-semibold text-app-bg" onClick={onRenderRest}>
        {tr(locale, `დარჩენილი სცენების შექმნა (${missing.length}) ✦${restCredits}`, `Render the remaining scenes (${missing.length}) ✦${restCredits}`, `Создать оставшиеся сцены (${missing.length}) ✦${restCredits}`)}
      </button>
    </div>
  ) : null;

  return (
    <DirectorBoard locale={locale} onClose={onClose} initial={initial ?? saved?.project} onApprove={(p, q) => void onApprove(p, q)} runs={runs} running={running} approving={approving} notice={notice} onRerun={onRerun}
      after={film && cutClips ? <FinalCutPanel locale={locale} project={film} clips={cutClips} /> : restPanel} />
  );
}
