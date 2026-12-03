# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

A training tracker with an AI coaching layer. The deployed app is a single `index.html` (HTML + CSS + vanilla JS), assembled by `build.py` from modular source files in `src/`. Auth and API proxying is handled by `worker.js` (Cloudflare Worker). Data is stored per-user under `users/{User}/log.json` and synced via the Worker. There is no frontend framework, no package manager, and no build toolchain beyond `build.py`.

## Development workflow

Edit files in `src/`, run `build.py`, then push:
```bash
python build.py
git add src/ build.py index.html && git commit -m "..." && git push
```

The app is served as a GitHub Pages static site. Changes are live as soon as the push lands.

To preview locally, open `index.html` directly in a browser — it works without a server (auth will redirect to login).

When changing `worker.js`, redeploy to Cloudflare manually after pushing.

## Source layout (`src/`)

| File | Purpose |
|---|---|
| `src/shell.html` | HTML structure; contains `{{STYLES}}` and `{{SCRIPTS}}` markers |
| `src/style.css` | All CSS |
| `src/js/state.js` | Global constants and shared mutable state (`sessions`, `lookup`, …) |
| `src/js/auth.js` | Login/logout, JWT token handling, all Worker sync functions |
| `src/js/exercises.js` | Exercise card UI, autocomplete, `getExercises()` |
| `src/js/log.js` | `saveSession()`, `resetForm()`, `onTypeChange()` |
| `src/js/history.js` | `parseLoading()`, `sessionPatellarVolume()`, `renderHistory()` |
| `src/js/charts.js` | Progression chart and KPS sensitivity chart |
| `src/js/coach.js` | `buildContext()`, `askCoach()`, `editUserContext()`, `tuneLoadings()` |
| `src/js/program.js` | Program tab: 12-week program setup, planning/adjust chat with the coach, week/session outline with planned-vs-actual deviations, Log-tab banner (`selectProgramSlot()`) |
| `src/js/calibrate.js` | Exercise wizard (new exercises on save, or Settings backfill): e1RM bodyweight? tendon? knee bodyweight? impact level → sets `e1rm_bodyweight`, `bodyweight`, back-solves `strain_factor` |
| `src/js/main.js` | Navigation, export, `initApp()`, `loadAll()` (entry point) |

`build.py` concatenates the JS modules in the order listed above (load order matters — `state.js` must be first, `main.js` last).

## Architecture

### Auth
A Cloudflare Worker (`worker.js`) handles login, token issuance (HMAC-signed JWT-like tokens), and proxies all GitHub and Anthropic API calls. The browser never holds the GitHub token or Anthropic API key directly.

### Data layer
- `users/{User}/log.json` — per-user session store; plain JSON array of session objects, sorted newest-first.
- `users/{User}/loading_lookup.json` — per-user patellar loading factors; synced via Worker `/lookup` endpoint.
- `localStorage['tl_sessions']` — local mirror of sessions; used as the working copy in the browser.
- `localStorage['tl_cfg']` — user config: `{ instructions }`.
- `localStorage['tl_lookup']` — local mirror of loading_lookup; seeded on load, updated via Worker.
- `users/{User}/program.json` — active 12-week program (or `null`); synced via Worker `/program`, mirrored to `localStorage['tl_program_{User}']`. Stores the plan and skipped flags only — a slot is *done* when a logged session carries `program: { id, slot }` matching it. An in-progress planning chat is kept in `localStorage['tl_program_draft_{User}']`.

### Sync logic (`syncToGitHub`, `pullFromGitHub`)
GitHub is the source of truth. `saveSession()` records the new session's id in `localStorage['tl_pending']`; on every save, the app:
1. Fetches `users/{user}/log.json` from GitHub via Worker GET `/log` (aborts the sync if this fails).
2. Merges remote sessions with local *pending* ones only, deduplicating by `session.id` (a `Date.now()` timestamp). Non-pending local sessions are dropped, so sessions deleted on GitHub stay deleted.
3. Sorts the merged array by date descending.
4. PUTs only `currentUser`'s sessions back via Worker PUT `/log`, then clears their pending ids. (`tl_sessions` is shared between users on one device, so without this filter another user's cached sessions would leak into this user's log.)

### Lookup sync (`syncLookupFromWorker`, `syncLookupToGitHub`)
- On `initApp()`, `syncLookupFromWorker()` fetches `GET /lookup` from the Worker, which reads `users/{user}/loading_lookup.json` from GitHub. Falls back to the static file at `./users/{User}/loading_lookup.json`.
- After any calibration change (`applyLookupUpdate`) or reset (`resetLookup`), `syncLookupToGitHub()` PUTs via Worker `/lookup`.

### Coaching context (`loadContextFiles`, `buildContext`, `askCoach`)
- On `initApp()`, `loadContextFiles()` fetches `./core-instructions.md` and `./users/{User}/user-context.md` in parallel.
- `askCoach()` assembles the system prompt as: `[coreInstructions || SYSTEM_PROMPT_FALLBACK, userContextMd, buildContext()]`, joined by `\n\n---\n\n`.
- Model: `claude-sonnet-4-6`, max 2048 tokens. API calls are proxied via Worker `POST /chat`.

### Program (`program.js`)
- Setup form suggests the 10 most frequent resistance exercises (`frequentExercises()`), plus a categorised `EXERCISE_LIBRARY` checklist and a search box (library + exercises.json + logged names, or a custom name); each selected one gets a goal and a "current best" set, defaulting to the logged set with the highest e1RM (`bestSet()`, same formula as the History chart, last 12 weeks first). Plus sessions/week and notes. It starts a coach chat whose system prompt is `[coreInstructions, PROGRAM_INSTRUCTIONS, user dir]`. The user dir comes from Worker `GET /userfiles` (every .md/.json in `users/{User}/` except program.json), with log/lookup/bodyweight/context swapped for their live in-memory state.
- The coach emits ` ```program ` (full 12-week JSON) or ` ```program-update ` (replacement sessions by slot id; only planned slots are changed). Replies render a collapsible preview plus a Save/Apply button.
- New programs are a template (`progression`: `schemes` of 12 weekly "3x10 RPE7" entries plus `progress` %/week, `exercises` with `e1rm`/`step`, `sessions` with a weekday `day`). `expandProgression()` computes every week's kg with `parseLoading()`'s e1RM formula and stores the result in `weeks`, so the rest of the app only sees loading strings. The older explicit week-by-week format is still accepted.
- After a program session is saved, `offerRecalibration()` lists exercises logged ≥ ~1 RPE off plan. The user ticks which to accept, and only those get a rescaled `e1rm` and recomputed planned slots (`rematerialize()`). `program-update` blocks can also change `exercises` anchors.
- In week 12 (or once all slots are done), "Plan next block" (`startNextBlock()`) opens a planning chat with the old template and each exercise's start vs end-of-block e1RM.
- Planned `loading`/`rpe` use the log's string format, so the Log tab pre-fills them via `addExercise()`; deviations compare normalized loading strings (`exerciseDeviations()`).

### Tabs
Four pages (`log`, `program`, `history`, `coach`) are toggled by adding/removing the `active` CSS class. `renderHistory()` and `renderProgram()` are called lazily when switching to their tabs.

## Key files

| File | Purpose |
|---|---|
| `index.html` | Assembled app (do not edit directly — generated by `build.py`) |
| `build.py` | Assembles `index.html` from `src/` sources |
| `worker.js` | Cloudflare Worker: auth, log sync, lookup sync, Anthropic proxy |
| `core-instructions.md` | AI coaching persona & weekly training architecture (loaded at runtime into every coach prompt) |
| `users/{User}/program.json` | Active 12-week program (created from the Program tab) |
| `users/Cas/log.json` | Cas's training sessions |
| `users/Cas/user-context.md` | Cas-specific coaching context: patellar tendonitis protocol, KPS rules, loading model |
| `users/Cas/loading_lookup.json` | Patellar loading factors for Cas's exercises |
| `users/Dries/log.json` | Dries's training sessions |
| `users/Dries/user-context.md` | Dries-specific coaching context (placeholder) |
| `log.json` | Legacy combined log (kept as backup; no longer used by the app) |

## Session data schema

```json
{
  "id": 1234567890,         // Date.now() — used for dedup
  "user": "Cas",            // "Cas" | "Dries"
  "date": "2026-06-15",
  "type": "Push",           // Pull | Push | Legs | Full body | Running | Cycling | Rugby | Badminton | Rest
  "exercises": [
    { "name": "incline dumbbell press", "loading": "3x8@42kg, 1x6@45kg", "rpe": "RPE9" }
  ],
  "energy": "average",      // above-average | average | below-average
  "sleep": "good",          // good | average | poor
  "kps": { "morning": "4", "post": "4" },  // Knee Pain Score, 0–10 (Cas only)
  "notes": "",              // May contain $IMPACT=<level> to override patellar load calc
  "program": { "id": 1761000000000, "slot": "w1s1" }  // optional: program slot this session fulfils
}
```

## Patellar loading model

Formula: `strain_factor × weight × √(sets × reps) × exp(max(0, RPE − 8))` (volume formula and RPE threshold from `src/loading_model.json`). Unilateral work has no separate term — it is baked into `strain_factor`.

- `bodyweight: true` exercises add `BODYWEIGHT_KG` (85 kg) to the bar weight.
- Multi-set loading strings (e.g., `"4x8@60kg, 1x6@65kg"`) are comma-separated; each part is summed.
- Cardio sessions use `loading_min × intensity_scale × duration`.
- Notes with `$IMPACT=<level>` override the computed value with a midpoint from `IMPACT_MIDPOINTS`.
- The coach can suggest factor updates via a `{"type":"lookup-update",...}` JSON block; the app renders an "Apply" button.

## Coaching context files

`core-instructions.md` defines the coach's persona, Push/Pull training split, and nutritional context. `users/Cas/user-context.md` adds the patellar tendonitis protocol and the KPS autoregulation rules (e.g., KPS ≥ 6 eliminates dynamic quad loading). These are fetched at runtime and injected into every coach system prompt — no manual update to `index.html` is needed when editing them.
