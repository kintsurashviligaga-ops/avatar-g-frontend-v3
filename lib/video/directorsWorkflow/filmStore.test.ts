/**
 * Phase 8.28: an approved film survives a closed panel or a reload — delivered clips stay, a rendering scene keeps its job
 * id, an unanswered start is flagged (maybe charged), and anything stale or damaged reads as nothing saved.
 */
import { emptyScene, type DwProject, type DwRuns } from './index';
import { DW_FILM_STORE_KEY, DW_FILM_TTL_MS, clearFilm, loadFilm, restoredRuns, saveFilm } from './filmStore';

const project: DwProject = {
  id: 'p', title: 't', logline: 'l', aspect: '9:16', resolution: '720p', characters: [],
  scenes: [1, 2, 3].map((n) => ({ ...emptyScene(`s${n}`), order: n, action: `a${n}` })),
  status: 'approved', version: 3,
};

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}

const runs: DwRuns = {
  s1: { sceneId: 's1', state: 'done', videoUrl: 'https://cdn/s1.mp4', jobId: 'j1', credits: 20 },
  s2: { sceneId: 's2', state: 'rendering', jobId: 'j2', credits: 20 },
  s3: { sceneId: 's3', state: 'starting' },
};

it('saves and loads the approved film with its runs', () => {
  const s = memory();
  saveFilm(s, project, runs, 1_000);
  const f = loadFilm(s, 2_000)!;
  expect(f.project.id).toBe('p');
  expect(f.runs.s1).toMatchObject({ state: 'done', videoUrl: 'https://cdn/s1.mp4' });
  expect(f.runs.s2).toMatchObject({ state: 'rendering', jobId: 'j2' });
});

it('restored runs: a start with no job id is start_unknown (maybe charged); waiting scenes go back to nothing', () => {
  const r = restoredRuns({ ...runs, s3: { sceneId: 's3', state: 'starting' } });
  expect(r.s3).toEqual({ sceneId: 's3', state: 'failed', error: 'start_unknown', refunded: false });
  expect(restoredRuns({ s1: { sceneId: 's1', state: 'waiting' } })).toEqual({});
  expect(restoredRuns({ s1: { sceneId: 's1', state: 'starting', jobId: 'j' } }).s1!.state).toBe('rendering');
});

it('a film older than 6 days (its clip links expire at 7), a damaged entry, or blocked storage reads as nothing saved', () => {
  const s = memory();
  saveFilm(s, project, runs, 0);
  expect(loadFilm(s, DW_FILM_TTL_MS + 1)).toBeNull();
  s.setItem(DW_FILM_STORE_KEY, '{not json');
  expect(loadFilm(s)).toBeNull();
  s.setItem(DW_FILM_STORE_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), project: { id: 'p', scenes: [] }, runs: {} }));
  expect(loadFilm(s)).toBeNull();
  const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('x'); } };
  expect(loadFilm(throwing)).toBeNull();
  expect(() => saveFilm(throwing, project, runs)).not.toThrow();
  expect(() => clearFilm(throwing)).not.toThrow();
  expect(loadFilm(null)).toBeNull();
});

it('drops runs for scenes not on the board, "done" without a playable https link, and unknown states', () => {
  const s = memory();
  s.setItem(DW_FILM_STORE_KEY, JSON.stringify({
    v: 1, savedAt: 5, project,
    runs: { s1: { state: 'done', videoUrl: 'javascript:alert(1)' }, s2: { state: 'exploded' }, s9: { state: 'done', videoUrl: 'https://cdn/x.mp4' }, s3: { state: 'failed', error: 'poll_timeout', jobId: 'j3' } },
  }));
  const f = loadFilm(s, 10)!;
  expect(Object.keys(f.runs)).toEqual(['s3']);
  clearFilm(s);
  expect(loadFilm(s, 10)).toBeNull();
});
