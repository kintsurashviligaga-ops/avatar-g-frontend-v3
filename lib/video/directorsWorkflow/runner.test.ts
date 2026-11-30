/**
 * The scene-by-scene run: a continuing scene waits for the clip before it, independent scenes render two at a time, a
 * scene whose source failed is never started (never charged), and a re-render reuses delivered clips.
 */
import { DW_HALT_ERRORS, deliveredClips, emptyScene, pendingScenes, resumableJobs, runFilm, sceneDependency, type DwPollResult, type DwProject, type DwScene, type DwStartResult } from './index';

const film = (frames: DwScene['firstFrame'][]): DwProject => ({
  id: 'p', title: 't', logline: 'l', aspect: '9:16', resolution: '720p', characters: [],
  scenes: frames.map((f, i) => ({ ...emptyScene(`s${i + 1}`), order: i + 1, action: `a${i + 1}`, firstFrame: f })),
  status: 'approved', version: 1,
});

/** A fake network: each started scene is ready after `ticks` polls, unless listed in `fail`. */
function fake(opts: { fail?: string[]; ticks?: number } = {}) {
  const started: Array<{ id: string; prev: string | null }> = [];
  let live = 0;
  let maxLive = 0;
  const polls = new Map<string, number>();
  const start = async (scene: DwScene, prev: string | null): Promise<DwStartResult> => {
    started.push({ id: scene.id, prev });
    live += 1;
    maxLive = Math.max(maxLive, live);
    return { ok: true, jobId: `job-${scene.id}`, credits: 10 };
  };
  const poll = async (jobId: string): Promise<DwPollResult> => {
    const id = jobId.slice(4);
    const n = (polls.get(id) ?? 0) + 1;
    polls.set(id, n);
    if (n < (opts.ticks ?? 2)) return { state: 'running' };
    live -= 1;
    return opts.fail?.includes(id) ? { state: 'failed', error: 'safety', refunded: true } : { state: 'ready', videoUrl: `https://cdn/${id}.mp4` };
  };
  const wait = async () => { await Promise.resolve(); };
  return { deps: { start, poll, wait }, started, get maxLive() { return maxLive; } };
}

it('scene dependency is the previous scene only when the card continues from it', () => {
  const p = film(['none', 'previous', 'none']);
  expect(p.scenes.map((s) => sceneDependency(p, s))).toEqual([null, 's1', null]);
});

it('independent scenes render at most two at a time; a continuing scene gets the previous clip', async () => {
  const p = film(['none', 'none', 'previous', 'none']);
  const f = fake();
  const runs = await runFilm(p, f.deps);
  expect(Object.values(runs).every((r) => r.state === 'done')).toBe(true);
  expect(f.maxLive).toBeLessThanOrEqual(2);
  expect(f.started.find((x) => x.id === 's3')!.prev).toBe('https://cdn/s2.mp4');
  expect(f.started.find((x) => x.id === 's1')!.prev).toBeNull();
  expect(deliveredClips(p, runs)).toEqual(['s1', 's2', 's3', 's4'].map((s) => `https://cdn/${s}.mp4`));
});

it('a failed scene blocks the scene that continues from it — never started, never charged — the rest go on', async () => {
  const p = film(['none', 'previous', 'none']);
  const f = fake({ fail: ['s1'] });
  const runs = await runFilm(p, f.deps);
  expect(runs.s1).toMatchObject({ state: 'failed', refunded: true });
  expect(runs.s2!.state).toBe('blocked');
  expect(runs.s3!.state).toBe('done');
  expect(f.started.map((x) => x.id)).not.toContain('s2');
  expect(deliveredClips(p, runs)).toBeNull();
});

it('re-rendering scene 1 and its blocked follower reuses nothing else and starts only those', async () => {
  const p = film(['none', 'previous', 'none']);
  const f = fake();
  const runs = await runFilm(p, f.deps, ['s1', 's2'], { s3: 'https://cdn/s3-old.mp4' });
  expect(f.started.map((x) => x.id)).toEqual(['s1', 's2']);
  expect(deliveredClips(p, runs, { s3: 'https://cdn/s3-old.mp4' })).toEqual(['https://cdn/s1.mp4', 'https://cdn/s2.mp4', 'https://cdn/s3-old.mp4']);
});

it('re-rendering a continuing scene alone reads the previous clip from the earlier run; without it the scene is blocked', async () => {
  const p = film(['none', 'previous']);
  const f = fake();
  await runFilm(p, f.deps, ['s2'], { s1: 'https://cdn/s1-old.mp4' });
  expect(f.started).toEqual([{ id: 's2', prev: 'https://cdn/s1-old.mp4' }]);
  const g = fake();
  const runs = await runFilm(p, g.deps, ['s2']);
  expect(runs.s2!.state).toBe('blocked');
  expect(g.started).toEqual([]);
});

it('a refused start fails the scene without polling; an aborted run starts nothing new', async () => {
  const p = film(['none', 'none', 'none']);
  const poll = jest.fn();
  const runs = await runFilm(p, { start: async () => ({ ok: false, error: 'invalid_input' }), poll, wait: async () => {} });
  expect(Object.values(runs).map((r) => r.state)).toEqual(['failed', 'failed', 'failed']);
  expect(poll).not.toHaveBeenCalled();
  const ac = new AbortController();
  ac.abort();
  const start = jest.fn();
  const r2 = await runFilm(p, { start, poll, wait: async () => {}, signal: ac.signal });
  expect(start).not.toHaveBeenCalled();
  expect(Object.values(r2).every((r) => r.state === 'waiting')).toBe(true);
});

describe('Phase 8.28: partial failures', () => {
  it('a billing refusal halts the run: scenes already rendering finish, no further scene is started or charged', async () => {
    const p = film(['none', 'none', 'none', 'none']);
    const started: string[] = [];
    const start = async (s: DwScene): Promise<DwStartResult> => {
      started.push(s.id);
      return s.id === 's2' ? { ok: false, error: 'insufficient_credits' } : { ok: true, jobId: `job-${s.id}`, credits: 10 };
    };
    const poll = async (jobId: string): Promise<DwPollResult> => ({ state: 'ready', videoUrl: `https://cdn/${jobId}.mp4` });
    const runs = await runFilm(p, { start, poll, wait: async () => {} });
    expect(started).toEqual(['s1', 's2']);
    expect(runs.s1!.state).toBe('done');
    expect(runs.s2).toMatchObject({ state: 'failed', error: 'insufficient_credits' });
    expect(runs.s3).toMatchObject({ state: 'blocked', error: 'run_halted', cause: 'insufficient_credits' });
    expect(runs.s4).toMatchObject({ state: 'blocked', error: 'run_halted' });
    expect(pendingScenes(p, runs)).toEqual(['s2', 's3', 's4']);
    for (const e of ['insufficient_credits', 'billing_unavailable', 'price_changed']) expect(DW_HALT_ERRORS.has(e)).toBe(true);
  });

  it('scene 3 times out while 1 and 2 are done: the job id is kept, and a re-render RESUMES it (no second start, no second charge)', async () => {
    const p = film(['none', 'none', 'none']);
    const started: string[] = [];
    const start = async (s: DwScene): Promise<DwStartResult> => { started.push(s.id); return { ok: true, jobId: `job-${s.id}`, credits: 10 }; };
    const slow = async (jobId: string): Promise<DwPollResult> => (jobId === 'job-s3' ? { state: 'running' } : { state: 'ready', videoUrl: `https://cdn/${jobId}.mp4` });
    const runs = await runFilm(p, { start, poll: slow, wait: async () => {}, maxPolls: 3 });
    expect(runs.s3).toMatchObject({ state: 'failed', error: 'poll_timeout', jobId: 'job-s3', refunded: false });
    expect(deliveredClips(p, runs)).toBeNull();
    expect(resumableJobs(runs)).toEqual({ s3: 'job-s3' });

    // Later the server has it: the resume only polls.
    const later = async (jobId: string): Promise<DwPollResult> => ({ state: 'ready', videoUrl: `https://cdn/${jobId}-late.mp4` });
    const prior = { s1: runs.s1!.videoUrl!, s2: runs.s2!.videoUrl! };
    const again = await runFilm(p, { start, poll: later, wait: async () => {} }, pendingScenes(p, runs), prior, resumableJobs(runs));
    expect(started).toEqual(['s1', 's2', 's3']);
    expect(again.s3).toMatchObject({ state: 'done', videoUrl: 'https://cdn/job-s3-late.mp4' });
    expect(deliveredClips(p, again, prior)).toEqual(['https://cdn/job-s1.mp4', 'https://cdn/job-s2.mp4', 'https://cdn/job-s3-late.mp4']);
  });

  it('a resumed job that the server failed (and refunded) ends failed+refunded; the next re-render starts a new one', async () => {
    const p = film(['none']);
    const start = jest.fn(async (): Promise<DwStartResult> => ({ ok: true, jobId: 'job-new', credits: 10 }));
    const runs = await runFilm(p, { start, poll: async () => ({ state: 'failed', error: 'timeout', refunded: true }), wait: async () => {} }, ['s1'], {}, { s1: 'job-old' });
    expect(start).not.toHaveBeenCalled();
    expect(runs.s1).toMatchObject({ state: 'failed', refunded: true, jobId: 'job-old' });
    expect(resumableJobs(runs)).toEqual({});
  });

  it('a start that never answered is start_unknown (maybe charged), never resumable and never retried by itself', async () => {
    const p = film(['none', 'previous']);
    const start = jest.fn(async (): Promise<DwStartResult> => { throw new Error('offline'); });
    const runs = await runFilm(p, { start, poll: jest.fn(), wait: async () => {} });
    expect(start).toHaveBeenCalledTimes(1);
    expect(runs.s1).toMatchObject({ state: 'failed', error: 'start_unknown' });
    expect(runs.s2!.state).toBe('blocked');
    expect(resumableJobs(runs)).toEqual({});
  });

  it('a resumed continuing scene does not wait for (or need) the scene before it', async () => {
    const p = film(['none', 'previous']);
    const start = jest.fn();
    const runs = await runFilm(p, { start, poll: async () => ({ state: 'ready', videoUrl: 'https://cdn/s2.mp4' }), wait: async () => {} }, ['s2'], {}, { s2: 'job-s2' });
    expect(start).not.toHaveBeenCalled();
    expect(runs.s2!.state).toBe('done');
  });
});
