# Video certification plan for GREEN day (Phase 8.28)

Prepared 2026-11-30 while production Supabase is paused. Nothing in this plan has been run against production. No paid
call, no merge, no flag change was made to write it. Every check below runs only after GG sends GREEN and approves the
budget in section 8.

**Input note.** GG mentioned a GPT deep-dive video audit. That document was not attached to the project and is not in
the project files, so this plan was written from the code on the branches listed below, the project history, and GG's
five asks of 2026-11-30 09:12Z. If the GPT audit names a check that is not here, add it to section 9.

**Code reviewed:** `main` 0ea1566 (Omni 1.2, #295, in production since 2026-11-12) and the Director's Workflow chain
#349 → #350 → #352 → #355 → #418 (head fe9a1b1), plus the paid Omni check script on #307 (bd90611).

## Georgian summary (მოკლედ)

- **Omni 1.2-ის ფასი სწორია.** კოდი ითვლის $12 / 1M ვიდეო-ტოკენს, 720p-ზე 5,792 ტოკენი/წმ, 1080p-ზე 8,688 ტოკენი/წმ. Google-ის Vertex-ის ფასების გვერდი (2026-11-30) ზუსტად ამას წერს. 10 წმ 720p კლიპი Google-ს უჯდება ≈ $0.70.
- **Director's Workflow-ის ფინანსები:** სრული ფასი ჩანს „ფილმის შექმნა ✦N“ ღილაკზე, დამტკიცებამდე. დამტკიცება მხოლოდ ბალანსს ამოწმებს, არაფერს ჭრის. თითო სცენა ცალკე ჩამოიჭრება მისი დაწყებისას, ხოლო ჩავარდნილი სცენა ავტომატურად ბრუნდება (status route, ref-ით, ერთხელ).
- **ნაპოვნი და გასწორებული ხარვეზები (ამ PR-ში):** (1) ბალანსი თუ შუა ფილმში ამოიწურა, დანარჩენი სცენები ჩერდება და არ ჩამოიჭრება; (2) სცენა, რომელსაც ბრაუზერმა პასუხს ვერ დაელოდა, „თავიდან“-ზე იმავე რენდერს ამოწმებს, მეორედ არ იხდი; (3) პანელის დახურვის ან გვერდის განახლების შემდეგ დასრულებული სცენები და მიმდინარე რენდერი ბრუნდება; (4) ფინალური მონტაჟის route 60 წამით იყო შეზღუდული, ახლა 300.
- **Longform (240 წმ) გამორთულია კოდში** და მისი cron არ არის დაგეგმილი. პროდაქშენის env-ს და ბაზას შენ ამოწმებ (ნაბიჯი C2, C3).

## 1. What "certified" means here

A check is PASS only when GG has seen the result on myavatar.ge (Production) and the ledger matches. Mocked tests and
this document are preparation, not certification. Each check has a pass rule written before the run, so the result
cannot be argued afterwards.

## 2. Preconditions (in this order)

1. GG pays Supabase, runs `launch/verify.sh`, and sends GREEN.
2. The release-candidate merge order owned by the thread "Certify release candidate before payment" runs first:
   #292 (Live 3.8, it also turns the lifecycle date guard green), then #426, then #427, then the runbook list. One GG card
   per PR. This plan does not change that order.
3. The Omni checks (Part A) need nothing new merged. Omni 1.2 is already in production. The script lives on #307, which is
   docs and tools only and is safe to merge at any point, or can be run from its branch.
4. The Director's Workflow test (Part B) needs #349, #350, #352, #355, #418 and this PR merged, in that order (each is
   stacked on the one before), then `DIRECTORS_WORKFLOW=admin` on Production and a redeploy. That env change is a GG
   card. `admin` means only admins see it. Never `everyone` before Part B passes.
5. Paid tests cannot run on a Preview (Previews refuse paid work: `lib/env/previewIsolation`) or on localhost (Workload
   Identity lets only Preview and Production reach Vertex). They run on myavatar.ge, signed in as GG.
6. GG approves the budget in section 8.

## Part A. Omni 1.2 production plan

### A1. Price check: code vs Google (done, static)

| Source | Video output | 720p | 1080p |
|---|---|---|---|
| Google Vertex pricing page, Gemini Omni table, read 2026-11-30 (cloud.google.com/model-garden/pricing) | 1.2 Flash **$12.00 / 1M**; 1.1 Flash $17.50 / 1M | 5,792 tokens/s | 8,688 tokens/s |
| `lib/video/omniClip.ts` `OMNI_VIDEO_OUT_USD_PER_MTOK`, `OMNI_OUT_TOKENS_PER_SEC` | 12 (1.2), 17.5 (1.1) | 5,792 | 8,688 |
| `lib/credits/unitEconomics.ts` `video.omni.*` rows | `(sec × tokPerSec × 12) / 1e6` | same | same |
| Google AI Studio pricing page (same model) | $12.00 / 1M, "≈ $0.07 per second", "~$0.70 for a 10 s clip", 1080p "with upsampling" $0.104/s | | |

**Verdict: they match.** No difference to flag. Per second this is $0.0695 at 720p and $0.1043 at 1080p, so a 10 s
clip costs Google ≈ $0.70 (720p) or ≈ $1.04 (1080p). On top, the code adds measured input + thinking ($0.0062), the
prompt reader, hosting, storage and a 10% retry share. The price book rows are computed from these lines, and
`lib/credits/priceBook.test.ts` fails if a row drifts from the rule.

Credits a user pays today (price book, GG card 2026-11-12 14:22Z):

| | 4 s | 6 s | 8 s | 10 s |
|---|---|---|---|---|
| Omni clip 720p | ✦20 | ✦29 | ✦38 | ✦47 |
| Omni clip 1080p | ✦29 | ✦43 | ✦57 | ✦71 |
| Omni extend / edit 720p | ✦25 | ✦35 | ✦44 | ✦53 |

⚠️ If the v8 pricing PRs (#351 wiring, `NEXT_PUBLIC_PRICING_V8`) are merged before this test, these numbers change
(the 65% engine gives 10 s 720p ✦83). Then the expected number is whatever the card shows, and the pass rule is
"card = ledger debit", not the table above.

Two facts the test must respect: Vertex keeps an Omni interaction for **7 days**, so "continue" (`გააგრძელე`) works only
on a clip made in the last 7 days; and Omni runs on `location/global` only.

### A2. The checks

| # | What | How | Expected price | Pass rule |
|---|---|---|---|---|
| O1 | New Georgian clip on 1.2 | #307 script C1 (4 s, 720p) | ✦20 | job id ends `m2` (made on `gemini-omni-1.2-flash`), the line is spoken once in Georgian, balance −20 |
| O2 | Continue O1 on 1.2 | #307 script C2 (+4 s, 720p) | ✦25 | id keeps `m2`, a continuous clip, balance −25 |
| O3 | **Two characters, two voices** | Video service, by hand: 8 s, 1080p, prompt below | ✦57 | two clearly different voices (male and female), each says only their own line, no narrator, each mouth moves only on its own line |
| O4 | **First frame = photo** | Video service: upload one portrait photo, 8 s, 720p, one Georgian line | ✦38 | `clip-check first` SSIM ≥ 0.90 (the 2026-10-25 probe measured 0.956), and by eye the person in frame 0 is the photo |
| O5 | **Lip-sync** | Judge on O3 and O4 at 0.5× speed | none | lips open and close with the syllables, no line starts before the mouth moves or after it stops (allow about one frame) |
| O6 | Refund path | Only if one of O1-O4 fails on Google's side | ✦0 net | the card says "refunded", the ledger shows the debit and `:refund` with the same ref |

The old C3 (continue a 1.1 clip) is retired: every 1.1 interaction expired by 2026-11-19 and we are not rolling
production back to 1.1 to make one. Run #307 with `--skip-c3`.

O3 prompt (paste as is):

> ორი ადამიანი თბილისის აივანზე, საღამოს თბილი შუქი. ნინო (ახალგაზრდა ქალი, მწვანე სვიტერი) ამბობს: „ხვალ ზღვაზე მივდივართ?" გიორგი (წვერიანი კაცი, ლურჯი პერანგი) პასუხობს: „კი, დილით ადრე."

O4 prompt: „ის კამერისკენ იღიმის და ამბობს: „გამარჯობა, ეს მე ვარ."" with GG's own portrait as the one photo.

### A3. Steps for GG (about 20 minutes)

1. In Terminal, make a throwaway copy of this branch for the free clip checker (it does not touch your own clone):
   `git clone --depth 1 -b claude/video-cert-828 https://github.com/kintsurashviligaga-ops/avatar-g-frontend-v3 ~/video-cert`
   (once this PR is merged, use `main`).
2. Install its ffmpeg once: `cd ~/video-cert && npm ci --ignore-scripts && node node_modules/ffmpeg-static/install.js`.
3. Follow `docs/v5.1-phase2/omni-paid-checks.md` on #307 steps 3-5 (cookie with `read -s`, dry run, then
   `node scripts/omni-checks/run.mjs --go --skip-c3`). That is O1 + O2, ✦45 cap.
4. In the app: make O3 and O4 from the Video service with the prompts above. Before each, the card shows the price. It
   must be ✦57 and ✦38.
5. Download O3 and O4 from the Library, then run
   `node scripts/video-cert/clip-check.mjs probe <file>` (expect 8.00 s, 1080×1920 or 720×1280, audio aac) and
   `node scripts/video-cert/clip-check.mjs first <O4.mp4> <your-photo.jpg>`.
6. Watch and listen to O1-O4 with headphones. Fill in the sign-off sheet (section 10).
7. `unset MYAVATAR_COOKIE`.

### A4. Ledger check (read-only SQL, Supabase SQL editor, project zwksnayknzggdcenqqxy)

```sql
-- The last hour of video charges and refunds for GG's account: every debit should have a matching clip or a :refund.
select l.created_at, l.delta, l.metadata->>'ref' as ref
from public.credit_ledger l
join auth.users u on u.id = l.user_id
where u.email = '<your sign-in email>'
  and l.created_at > now() - interval '1 hour'
order by l.created_at;
```

Pass: the sum of negative deltas equals O1 + O2 + O3 + O4 at the card prices, and every failed render has a positive
row whose ref is the debit ref plus `:refund`.

## Part B. Director's Workflow E2E (manual, after the five PRs and this one are merged)

### B0. Setup

- `DIRECTORS_WORKFLOW=admin` on Production, redeploy (GG card). Check: as GG the Director entry appears in the studio;
  in a private window as a non-admin it does not (`GET /api/video/director-workflow` answers 404).
- Note your balance before you start.

### B1. Idea → storyboard (free)

1. Open the Director panel. Type the idea:
   „ნინო თბილისის ძველ უბანში ყავას სვამს, მერე ქუჩაში გამოდის და მეგობარს ურეკავს. საღამო, თბილი შუქი."
2. Pick 9:16, 720p (whole film). Ask for 2 scenes.
3. Pass: a storyboard with 2 scene cards appears; the balance has NOT moved (planning is free, GG decision 2026-11-14).
4. On the cards: one character „ნინო" with a look (face, hair, clothes, no background), each scene 8 s with one
   Georgian line, scene 2 set to **"Continue previous scene"** (წინა სცენის გაგრძელება). Set it by hand if the planner
   chose "Fresh shot".

### B2. Approval (price shown, nothing charged)

1. Each card shows its own price. Expected with two 8 s Georgian scenes at 720p: ✦38 + ✦38. (A Georgian line always
   renders on Omni; at 1080p each would be ✦57.)
2. The footer reads "2 scenes · 16 s · ✦76" and the button reads "Create film ✦76".
3. Pass: card prices add up to the button's total, and the total is visible BEFORE you tap.
4. Tap "Create film ✦76". Pass: the button turns into "Checking your balance…" and cannot be tapped twice; the balance
   has still not moved after the check (approve only checks).

### B3. Scene 1 and Scene 2 render

1. Scene 1 starts. Pass: balance drops by exactly ✦38 when scene 1 starts, not ✦76.
2. Scene 2 waits for scene 1 (it continues from scene 1's last frame), then starts. Pass: balance drops by another ✦38
   only when scene 2 starts.
3. Both cards show "Ready ✓" with a player.

### B4. Scene continuity (the check GG asked to highlight)

Scene continuity is built from two mechanisms. Test both separately.

| Mechanism | Where | What it guarantees |
|---|---|---|
| "Continue previous scene" | scene route: `extractLastFrame(previous clip)` becomes scene 2's first frame | the first frame of scene 2 IS the last frame of scene 1: same face, clothes, place, light, at the cut |
| Character look text | `scenePrompt.ts`: each character's look, word for word, in every scene they appear in | the model is told the same face and clothes every time. This is text only: on a "Fresh shot" scene the face can drift |

**How to verify (B4a, continuous cut):**

1. Download both scene clips from the Library (or long-press the players).
2. Run `node scripts/video-cert/clip-check.mjs seam scene1.mp4 scene2.mp4`.
3. Pass, measured: `SSIM last→first ≥ 0.80` (the new scene starts on the old scene's last frame) and `Brightness Δ ≤ 15`
   (the lighting did not jump at the cut).
4. Pass, by eye: open the four stills it writes (`*.cert-seam-A-last.png`, `*.cert-seam-B-first.png`,
   `*.cert-face-A.png`, `*.cert-face-B.png`) side by side and tick each row:
   - Face: same person (eyes, nose, jaw, age), not a look-alike.
   - Hair: same colour, length, parting.
   - Clothes: same garment, same colour, same details (buttons, collar, logo, jewellery).
   - Light: same direction (which side of the face is bright), same warmth (evening amber stays amber), same time of day.
   - Place: the background at the cut is the same place, unless the scene says she walked out.
5. Watch the final cut (B5) at the cut point at 0.5× speed: there should be no visible jump.

**B4b, fresh shot (honest limit).** Change scene 2 to "Fresh shot", re-plan or re-approve, and render again (another
✦38). Expect: same clothes and hair colour usually hold (the look text), the face may differ and the light can change.
This is a known limit, not a bug: only "Continue previous scene" carries the picture across. See decision D1 in
section 7 for the fix options. Record what you see; do not count B4b as a fail of the build.

### B5. Final cut and Lyria music

1. With both scenes delivered, the "Final cut · free" panel appears.
2. First cut without music. Pass: a 16 s film plays, the balance did not move, and the panel says it was saved to the
   Library.
3. Turn music on, type „add cinematic music to the whole film". Pass: the button shows "+ music ✦3" (Lyria bed under
   60 s, price book `music.under60`) before you tap.
4. Cut again. Pass: balance −3 only; the music sits under the dialogue (the Georgian lines stay clear); the film replaces
   the earlier one in the Library (one Library item, id `dwfilm_<project id>`), it does not add a second.
5. If the music fails, pass means: the card says the music could not be made, and the ✦3 came back (`:refund`).

### B6. Library

Pass: the Library shows the film once, it plays, and the two scene clips are there too (each delivered scene is filed
by the status route).

### B7. Partial-failure drills (the "Missing pieces" fixes in this PR)

Run at least D1 and D3. D2 needs a second account or a temporary balance; skip it if inconvenient, the mocked tests
cover it.

| Drill | How | Pass |
|---|---|---|
| D1 Reload mid-film | Approve a 2-scene film, and while scene 2 shows "Rendering…" reload the page and reopen the Director panel | scene 1 still shows its clip, scene 2 comes back as "Rendering…" and finishes, the balance moved only ✦38 + ✦38 in total (no second charge) |
| D2 Credits run out | Start a 3-scene film with a balance that covers only scene 1 | scene 1 delivers; scene 2 shows "Failed" (not enough credits, nothing charged); scene 3 shows "Paused · not started, not charged"; a "Render the remaining scenes (2) ✦N" button appears with a price. Top up, tap it, scenes 2 and 3 render and charge once each |
| D3 Scene fails on Google's side | Put a blocked request in scene 2 (for example a well-known real person's name, which Omni refuses) | scene 2 shows "Failed · refunded", the ledger shows the debit and its `:refund`; the final cut stays hidden; "Re-render" on scene 2 after fixing the text charges once more and completes the film |

### B8. Ledger check for the film (read-only SQL)

```sql
-- Every scene of one Director film: its job, its charge, and what is left of it after refunds.
select j.created_at, (j.params->>'order')::int as scene, j.params->>'engine' as engine, j.status,
       (j.params->'_reserve'->>'credits')::int as charged,
       (select coalesce(sum(l.delta), 0) from public.credit_ledger l
         where l.user_id = j.user_id
           and (l.metadata->>'ref' = j.params->'_reserve'->>'ref'
                or l.metadata->>'ref' like (j.params->'_reserve'->>'ref') || ':%')) as net
from public.generation_jobs j
join auth.users u on u.id = j.user_id
where u.email = '<your sign-in email>'
  and j.params->>'op' = 'dw-scene'
  and j.created_at > now() - interval '3 hours'
order by j.created_at;
```

Pass: a delivered scene has `net = −charged`; a failed scene has `net = 0`; there is exactly one row per scene start
(plus one per re-render you tapped).

## Part C. Long-form video (240 s) safety

| | Check | Result |
|---|---|---|
| C1 | Code default | **OFF.** `isLongformEnabled` is true only for `LONGFORM_VIDEO_ENABLED` = 1/true/yes/on (`lib/video/longform/plan.ts`). The create, status, cancel and cron routes answer 404 before auth when it is off. |
| C2 | Cron | **Not scheduled.** `/api/cron/longform-tick` is not in `vercel.json` `crons`. |
| C3 | Production env | **GG to confirm.** The Vercel env listing this session can read is partial (52 entries were cut off), and `LONGFORM_VIDEO_ENABLED` was not among the readable ones. Confirm in Terminal: `vercel env ls production \| grep -i longform`. Pass: no output. |
| C4 | Migration `20261001b_longform_jobs.sql` | **GG to confirm after GREEN** (the database is paused, so it cannot be read now). Run: `select to_regclass('public.longform_jobs') as jobs, to_regclass('public.longform_scenes') as scenes;` Pass: both `null`. Do not apply it. |
| C5 | Not in any GREEN-day list | It is not in the runbook merge list, `VERCEL_ENV_COPY_PASTE.md`, or this plan's env changes. |

Rule until GG says otherwise: long-form stays dark and its migration stays unapplied until the Director's Workflow has
passed a 10-scene film (B-series repeated with 10 scenes, after the 2-scene pass).

## Part D. Financial safeguards review (static, Director's Workflow code)

| GG's requirement | Code | Verdict |
|---|---|---|
| The user sees the total before approving | `DirectorBoard`: per-card price and footer total; button label "Create film ✦N" from `quoteProject`, same pricer as each scene | ✅ |
| Approval does not charge | `approve/route.ts`: price re-checked (409 `price_changed` if the board's total differs), `hasSufficientBalance` for the WHOLE film, nothing written | ✅ (see note 1) |
| Each scene is charged when it renders | `scene/route.ts`: job row with `_reserve`, then `deductCredits(userId, credits, ref)` for that scene only, then submit | ✅ |
| A failed scene refunds automatically | submit refusal → `refundDebitByRef` in the scene route; render failure or 12-minute hard cap → status route refunds by ref; idempotent `:refund`, so a repeat poll cannot pay twice | ✅ |
| A scene that cannot start is never charged | continuing scene whose source failed → `blocked`, never started; first-frame extraction runs BEFORE the debit | ✅ |
| Double tap | approve button locked (#418); scene route idempotency key per project+scene for 120 s | ✅ |
| Music bed | priced before the tap (`quote: true`), debited when made, refunded on a miss | ✅ |

Notes:

1. **No hold.** GG's decision 3 (2026-11-14) said "hold the total on approve". The code checks the balance instead and
   charges per scene; PR C says a real ledger reservation is a billing change it did not make. Effect: if the balance
   is spent elsewhere during the film, a later scene gets "not enough credits". Before this PR every remaining scene
   then tried and failed one by one; now the run halts cleanly (Part E, F1). A true hold stays a decision for GG (D2).
2. **Mid-film price change.** If prices change between approve and a scene (a deploy), the scene route refuses free with
   `price_changed`, and the run now halts instead of trying the rest.
3. **Abandoned render.** If nobody polls a scene again (tab closed and never reopened), the status route cannot refund
   it. Two things still cover it: reopening the panel now resumes polling (F3), and the render drainer reaps rows with
   `_reserve` after 30 minutes when `RENDER_DRAINER_ENABLED` is set. That env is one of GG's open checks from 8.27.

## Part E. Logic gaps found, and the fixes in this PR

| # | Gap ("what happens if…") | Before | Fix (this PR, flag stays off) |
|---|---|---|---|
| F1 | Scene 2's start is refused for billing (no credits, ledger down, price changed) | every remaining scene tried in turn and failed the same way | the run **halts**: waiting scenes read "Paused · not started, not charged" (`run_halted`), and a "Render the remaining scenes (n) ✦N" button shows the price of what it will start |
| F2 | Scene 3 times out in the browser while scenes 1 and 2 are done | marked failed with `refunded: false`; "Re-render" started and charged a SECOND render while the first could still deliver or be refunded | the job id is kept (`poll_timeout`); "Re-render" **resumes** the same job (polls only, no new charge); only a job the server failed and refunded is started again |
| F3 | The panel is closed or the page reloads mid-film | the board came back empty; scenes 1-2 were only in the Library; the rendering scene was lost; the only way to a final cut was to approve and pay for the whole film again | the approved film and its runs are kept in this browser for 6 days (clip links live 7); reopening restores delivered clips and resumes rendering scenes by job id |
| F4 | A start request got no answer (network drop) | labelled `network`, Re-render offered as if nothing was charged | `start_unknown`: "Connection lost · check the Library and balance first"; never retried by itself |
| F5 | The final cut with a music bed on a long film | `cut/route.ts` asks for 300 s, but `vercel.json`'s `app/api/video/**` glob caps it at 60 s (Lyria alone can take ~30 s) | `vercel.json` gives `app/api/video/director-workflow/cut/route.ts` 300 s, listed before the glob |

Tests: `lib/video/directorsWorkflow/runner.test.ts` (5 new cases: halt, timeout resume, refunded resume, unanswered
start, resumed continuing scene), `filmStore.test.ts` (4), `DirectorStudio.test.tsx` (2: reload resume, credits run out
then render the rest), `scripts/video-cert/clip-check.test.ts` (2, one end to end with ffmpeg). The whole Director's
Workflow suite: 63 tests pass; `tsc --noEmit` 0 errors; eslint clean on the changed folders.

## 7. Open decisions for GG (not changed in this PR)

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Face continuity on "Fresh shot" scenes | (a) leave as text-only, tell users to use "Continue previous scene" for the same person; (b) send the character's first delivered frame as a reference image on later fresh shots (Omni `reference_to_video`; Veo 2-3 reference images force 8 s and change the Veo price) | (a) for launch, (b) as a priced follow-up after B4b shows how much the face drifts |
| D2 | Hold the film's total on approve | (a) keep balance check + per-scene charge + clean halt (this PR); (b) a real ledger hold (billing change, needs a migration) | (a) for launch |
| D3 | A photo as a scene's first frame | the server supports `firstFrame: 'photo'`, but the board offers only "Continue" and "Fresh shot", and the browser never sends a photo | leave hidden for launch |

## 8. Budget for GREEN day (Vertex, approve before running)

| Part | Credits at card price | Google cost (approx.) |
|---|---|---|
| A: O1 ✦20 + O2 ✦25 + O3 ✦57 + O4 ✦38 | ✦140 | ≈ $2.0 |
| B: 2-scene film ✦76 + music ✦3 + B4b fresh shot ✦38 | ✦117 | ≈ $1.7 |
| B7 drills (D1, D3 with one re-render) | ≈ ✦152 | ≈ $2.2 |
| **Total** | **≈ ✦410** | **≈ $6** |

Ask: approve **$8** for Vertex video on GREEN day, stopping at the first unexpected charge. Refunded failures cost
Google nothing for a refused submit, and the full clip price for a render Google finished but we could not deliver.

## 9. Conflicts and merge notes

- This PR is stacked on #418 (`claude/ui-polish-824-director`) and merges after it.
- No file overlaps with #292, #427 (adds `docs/release/PHASE_8.27_RC_CERTIFICATION.md` only in `docs/release/`) or
  #426 for the code files. `vercel.json` is touched by both this PR and #426, in different hunks (this PR adds 3 lines
  after the `app/api/video/longform/route.ts` entry, #426 edits lines from 57 on and the build command). Git should merge
  them cleanly; if not, keep both.
- #426 adds `tsc --noEmit && next lint` to the Vercel build. This stack passes both locally.
- Add any check the GPT audit asks for here before GREEN.

## 10. Sign-off sheet (GG fills in on GREEN day)

| Check | Result | Note |
|---|---|---|
| O1 Georgian clip on 1.2 (`m2`), ✦20 | | |
| O2 Continue on 1.2, ✦25 | | |
| O3 Two different voices, no narrator, ✦57 | | |
| O4 First frame = photo, SSIM ____ , ✦38 | | |
| O5 Lip-sync on O3 / O4 | | |
| A4 Ledger = card prices | | |
| B1 Storyboard free | | |
| B2 Total shown before approve, approve charged nothing | | |
| B3 Each scene charged on start only | | |
| B4a Continuity: SSIM ____ , Δ brightness ____ , face / hair / clothes / light ticked | | |
| B4b Fresh-shot drift noted | | |
| B5 Final cut free, music ✦3, refund on miss | | |
| B6 Library: one film, plays | | |
| B7 D1 reload resume, no second charge | | |
| B7 D3 failed scene refunded, re-render completes | | |
| B8 Ledger per scene | | |
| C3 `LONGFORM_VIDEO_ENABLED` absent in Production | | |
| C4 `longform_jobs` and `longform_scenes` absent | | |
