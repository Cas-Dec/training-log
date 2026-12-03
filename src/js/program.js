// ── PROGRAM ────────────────────────────────────────────────────────
// A 12-week resistance program built with the coach. Completion is derived
// from the log: a session tagged { program: { id, slot } } fulfils that slot.
// program.json only stores the plan itself and which slots were skipped.
const PROGRAM_WEEKS = 12;
const PROGRAM_GOALS = ['Strength', 'Hypertrophy', 'Power', 'Endurance', 'Injury rehab', 'Maintenance'];
const PROGRAM_TYPES = ['Pull', 'Push', 'Legs', 'Upper body', 'Full body', 'Accessory'];
const PROGRAM_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Default exercise library for the setup form, so a user without a log still
// has something to pick from. Names follow exercises.json where they overlap.
const EXERCISE_LIBRARY = {
  'Squat & knee': ['squats', 'goblet squats', 'leg press', 'bulgarian split squats', 'step-ups', 'leg extensions', 'spanish squat', 'terminal knee extensions'],
  'Hinge & hamstrings': ['deadlifts', 'romanian deadlifts', 'single leg romanian deadlift', 'good mornings', 'hip thrusts', 'prone leg curls', 'nordic hamstring falls', 'back extensions'],
  'Push': ['bench press', 'flat dumbbell press', 'incline dumbbell press', 'dips', 'push-ups', 'overhead press', 'machine press'],
  'Pull': ['pull-ups', 'chin-ups', 'lat cable pull downs', 'barbell rows', 'dumbbell rows', 'seated machine rows', 'face pulls'],
  'Shoulders & arms': ['lateral raise', 'rear delt machine fly', 'cable external rotation', 'bicep curls', 'hammer curls', 'skullcrushers', 'triceps push down'],
  'Calves & shins': ['standing calf raises', 'single leg calf raises', 'tibialis raises'],
  'Core': ['plank', 'ab rollout', 'pallof press', 'hanging knees to chest', 'dead bug'],
  'Power & plyometrics': ['power clean', 'clean pulls', 'box jump', 'vertical jumps'],
};

// The planning/adjust chat in progress: { mode: 'create'|'adjust', setup?, messages }.
// Mirrored to localStorage so a reload mid-conversation doesn't lose it.
let programChat = null;
// Without a program, the welcome card is shown until the user picks "set up".
let programSetupChosen = false;
// "Adjust program" opens the manual editor over the outline.
let programEditing = false;

const PROGRAM_FORMAT = `Loading strings use the training log's exact format:
- "<sets>x<reps>@<weight>kg", several set groups comma-separated: "3x8@60kg, 1x6@65kg"
- timed sets: "3x30s@0kg"; bodyweight with no added load: "@0kg"; bands: "3x12@red"
- explicit loading strings always carry concrete weights, derived from the athlete's recent performance in the log
rpe is a target like "RPE8" (or ""). note is an optional short cue (tempo, rest, substitution rule), else "".
Exercise names are lower-case; reuse a name exactly as it appears in the log when the exercise has been done before.
Session type is one of: ${PROGRAM_TYPES.join(', ')}. Resistance sessions only — sports and cardio are logged separately.
Output JSON compactly (no indentation, no comments) to save space.`;

// Design rules for both creating and adjusting, learned from programs that drifted.
const PROGRAM_PRINCIPLES = `Programming rules:
- Rank the athlete's goals (user context). The top goal gets its own progressive work; e.g. tendon rehab needs load that climbs over the weeks, not only a static isometric.
- The log also holds sports and cardio. Plan around that load (frequency, impact, which days) and keep lower-body volume sensible on top of it.
- Starting loads: calibrate from the last ~4 weeks of the log, so week-1 weights hit the target RPE. If recent sets are well below the all-time best, start from recent. Progress so each week's weight follows from its reps and RPE.
- Keep sessions similar in length (within one exercise of each other) and make each label match its content.
- Deload every 4–6 weeks, not only at the end.`;

const PROGRAM_INSTRUCTIONS = `## Task: design a ${PROGRAM_WEEKS}-week program
You are designing a ${PROGRAM_WEEKS}-week resistance training program together with the athlete. Their full user directory (training log, context, loading lookup, bodyweight, …) is included below.

1. First discuss: propose the overall structure (phases, weekly split, progression scheme, deloads) and ask any clarifying questions. Keep it short. Do not output the full program until the athlete agrees with the structure.
2. Once agreed, output the program as ONE fenced block tagged \`program\`. It is a template: the same sessions repeat every week, and the app computes every weight.
\`\`\`program
{"weeks":[{"week":1,"focus":"Accumulation"}],"schemes":{"main":{"progress":1,"weeks":["3x10 RPE7"]},"warmup":{"weeks":["3x45s@0kg RPE7"]}},"exercises":{"back squat":{"scheme":"main","e1rm":140,"step":2.5,"note":""},"spanish squat":{"scheme":"warmup"}},"sessions":[{"label":"Lower A","type":"Legs","day":"Mon","exercises":["spanish squat","back squat"]}]}
\`\`\`
(The example is truncated: "weeks" and every scheme's "weeks" have exactly ${PROGRAM_WEEKS} entries.)
- A scheme entry is "<sets>x<reps> RPE<n>", from which the app computes the weight, or a literal loading containing "@" (e.g. "3x45s@0kg RPE7", "3x8@0kg RPE8") for timed, unloaded or band work.
- progress: % e1RM gain per week, compounding from week 1.
- e1rm: the exercise's current estimated 1RM in kg, from the History chart's formula: weight × (1 + reps × (1 + (10 − RPE)/10) / 30), using the best recent set. For bodyweight-loaded exercises (weighted pull-ups, dips) it is the added-weight equivalent. Required when the scheme has computed entries.
- step: the weight increment (e.g. 2 for dumbbells, 2.5 for barbells, 1 for machines).
- max (optional): the heaviest weight available, e.g. the gym's heaviest dumbbell. Past it the app keeps that weight and adds reps.
- day: ${PROGRAM_DAYS.join(', ')}. Ask the athlete which weekday each session falls on.
- One entry in "sessions" per session per week.
${PROGRAM_PRINCIPLES}
${PROGRAM_FORMAT}`;

const PROGRAM_ADJUST_INSTRUCTIONS = `## Task: adjust the current program
The athlete's current ${PROGRAM_WEEKS}-week program is included at the end, with each session's status (done / skipped / planned) and, for done sessions, how the logged session deviated from the plan. Help them revise it. Only sessions with status "planned" can be changed.

First discuss briefly. Once agreed, output the changes as ONE fenced block tagged \`program-update\`, containing only the sessions you change (identified by their slot id) and optionally new week focus labels:
\`\`\`program-update
{"sessions":[{"slot":"w5s1","label":"Lower A","type":"Legs","exercises":[{"name":"back squat","loading":"4x4@115kg","rpe":"RPE7","note":""}]}],"weeks":[{"week":5,"focus":"Deload"}]}
\`\`\`
If the program has a progression (shown in the status), you can also include "exercises":{"back squat":{"e1rm":135}} to change an exercise's e1rm, step, max, scheme or note. The app then recomputes that exercise in every planned session. Prefer this over rewriting sessions when only the weights should move.
When done sessions show a consistent gap between planned and logged RPE for an exercise, recalibrate that exercise's remaining loads.
${PROGRAM_PRINCIPLES}
${PROGRAM_FORMAT}`;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

function programDraftKey() { return `tl_program_draft_${currentUser}`; }

function saveProgramLocally() {
  localStorage.setItem(`tl_program_${currentUser}`, JSON.stringify(program));
  syncProgramToGitHub();
}

// ── Slots & status ──

function programSlots() {
  return program ? program.weeks.flatMap(w => w.sessions) : [];
}

function slotWeek(slot) { return +slot.match(/^w(\d+)/)[1]; }

function slotLabel(s) {
  const [, w, n] = s.slot.match(/^w(\d+)s(\d+)/);
  return `W${w} · S${n}${s.day ? ' · ' + s.day : ''}${s.label ? ' · ' + s.label : ''}`;
}

function slotLog(slot) {
  if (!program) return null;
  return sessions.find(s => (s.user || 'Cas') === currentUser
    && s.program?.id === program.id && s.program.slot === slot) || null;
}

function nextSlot() {
  return programSlots().find(s => !s.skipped && !slotLog(s.slot)) || null;
}

// ── Planned vs actual ──

// "4x8@0kg" ≡ "4x8", "120kg" ≡ "120", whitespace and case ignored.
function normLoading(l) {
  return (l || '').toLowerCase().replace(/\s+/g, '').replace(/kg/g, '').replace(/@0(?![\d.])/g, '');
}

function normRpe(r) {
  const m = (r || '').toString().match(/[\d.]+/);
  return m ? String(+m[0]) : '';
}

// Matches exercises by name. Kinds: same | changed | missing | added.
// An RPE difference only counts when both sides recorded one.
function exerciseDeviations(planned, logged) {
  const done = new Map(logged.map(e => [(e.name || '').toLowerCase().trim(), e]));
  const rows = planned.map(p => {
    const key = p.name.toLowerCase().trim();
    const a = done.get(key);
    if (!a) return { kind: 'missing', planned: p };
    done.delete(key);
    const rpeDiffers = p.rpe && a.rpe && normRpe(p.rpe) !== normRpe(a.rpe);
    const same = normLoading(p.loading) === normLoading(a.loading) && !rpeDiffers;
    return { kind: same ? 'same' : 'changed', planned: p, actual: a };
  });
  return [...rows, ...[...done.values()].map(a => ({ kind: 'added', actual: a }))];
}

function slotRows(s) {
  const log = slotLog(s.slot);
  return log
    ? exerciseDeviations(s.exercises, log.exercises || [])
    : s.exercises.map(p => ({ kind: 'planned', planned: p }));
}

function fmtEx(e) { return `${e.loading || '—'}${e.rpe ? ' ' + e.rpe : ''}`; }

// ── Validation ──

function normalizeProgramSession(s, slot) {
  if (!/^w\d+s\d+$/.test(slot || '')) throw new Error('A session has no valid slot id.');
  if (!Array.isArray(s.exercises)) throw new Error(`Session ${slot} has no exercise list.`);
  return {
    slot,
    label: s.label || '',
    type: PROGRAM_TYPES.includes(s.type) ? s.type : 'Full body',
    exercises: s.exercises.map(e => {
      const rpe = normRpe(e.rpe);
      return { name: (e.name || '').toLowerCase().trim(), loading: e.loading || '', rpe: rpe ? `RPE${rpe}` : '', note: e.note || '' };
    }).filter(e => e.name),
    ...(PROGRAM_DAYS.includes(s.day) ? { day: s.day } : {}), // absent → applyProgramUpdate keeps the old day
    skipped: false,
  };
}

// ── Progression: the app computes the weights ──
// program.progression = { schemes: { key: { progress, weeks[12] } }, exercises: { name: { scheme, e1rm, step, note } }, sessions: [{ label, type, day, exercises: [names] }] }
// e1RM follows parseLoading() (the History chart); for bodyweight-loaded exercises it is the added-weight equivalent.

function parseSchemeEntry(entry) {
  const m = String(entry || '').trim().match(/^(.*?)\s*(?:RPE\s*([\d.]+))?$/i);
  return { set: m[1].trim(), rpe: m[2] ? `RPE${+m[2]}` : '' };
}

function isComputedEntry(entry) { return !parseSchemeEntry(entry).set.includes('@'); }

// The exercise as planned in `week`: a literal scheme entry as-is, else the weight that hits sets×reps at the RPE.
function progressionExercise(prog, name, week) {
  const ex = prog.exercises[name], scheme = prog.schemes[ex.scheme];
  const { set, rpe } = parseSchemeEntry(scheme.weeks[week - 1]);
  if (!isComputedEntry(scheme.weeks[week - 1])) return { name, loading: set, rpe, note: ex.note || '' };
  const [, sets, reps] = set.match(/^(\d+)\s*x\s*(\d+)$/i);
  const bw = isBodyweightLoadedExercise(name) ? BODYWEIGHT_KG : 0;
  const rpeMult = 1 + (10 - (+normRpe(rpe) || 10)) / 10;
  const total = (ex.e1rm + bw) * (1 + (scheme.progress || 0) / 100) ** (week - 1) / (1 + reps * rpeMult / 30);
  const step = ex.step || 2.5;
  const kg = Math.max(0, Math.round((total - bw) / step) * step);
  // Equipment cap (e.g. heaviest dumbbell): hold the weight and add reps for the same e1RM
  if (ex.max && kg > ex.max) {
    const capReps = Math.round(((total * (1 + reps * rpeMult / 30)) / (ex.max + bw) - 1) * 30 / rpeMult);
    return { name, loading: `${sets}x${capReps}@${ex.max}kg`, rpe, note: ex.note || '' };
  }
  return { name, loading: `${sets}x${reps}@${+kg.toFixed(2)}kg`, rpe, note: ex.note || '' };
}

function normalizeProgression(data) {
  const { schemes, exercises, sessions } = data;
  if (!schemes || !exercises || !Array.isArray(sessions) || !sessions.length) throw new Error('The program needs schemes, exercises and sessions.');
  for (const [key, s] of Object.entries(schemes)) {
    if (!Array.isArray(s.weeks) || s.weeks.length !== PROGRAM_WEEKS) throw new Error(`Scheme "${key}" needs ${PROGRAM_WEEKS} weekly entries.`);
    const bad = s.weeks.find(w => isComputedEntry(w) && !/^\d+\s*x\s*\d+$/i.test(parseSchemeEntry(w).set));
    if (bad !== undefined) throw new Error(`Scheme "${key}" has an entry "${bad}" that is neither "3x10 RPE7" nor a loading with "@".`);
  }
  const ex = {};
  for (const [raw, e] of Object.entries(exercises)) {
    const name = raw.toLowerCase().trim();
    const scheme = schemes[e.scheme];
    if (!scheme) throw new Error(`Exercise "${name}" uses unknown scheme "${e.scheme}".`);
    const computed = scheme.weeks.some(isComputedEntry);
    if (computed && !(+e.e1rm > 0)) throw new Error(`Exercise "${name}" needs an e1rm for scheme "${e.scheme}".`);
    ex[name] = { scheme: e.scheme, ...(computed ? { e1rm: +e.e1rm, step: +e.step || 2.5, ...(+e.max > 0 ? { max: +e.max } : {}) } : {}), note: e.note || '' };
  }
  const sess = sessions.map(s => {
    const names = (s.exercises || []).map(n => String(n).toLowerCase().trim());
    const missing = names.find(n => !ex[n]);
    if (missing) throw new Error(`Session "${s.label}" uses "${missing}", which has no entry under exercises.`);
    return { label: s.label || '', type: s.type, ...(PROGRAM_DAYS.includes(s.day) ? { day: s.day } : {}), exercises: names };
  });
  return { schemes, exercises: ex, sessions: sess };
}

function expandProgression(prog, focus = []) {
  return Array.from({ length: PROGRAM_WEEKS }, (_, i) => ({
    week: i + 1,
    focus: focus[i] || '',
    sessions: prog.sessions.map((s, j) => normalizeProgramSession(
      { ...s, exercises: s.exercises.map(n => progressionExercise(prog, n, i + 1)) }, `w${i + 1}s${j + 1}`)),
  }));
}

// Recomputes `names` in every still-planned slot; done and skipped slots keep what they had.
function rematerialize(names) {
  const prog = program.progression;
  for (const w of program.weeks) for (const s of w.sessions) {
    if (s.skipped || slotLog(s.slot)) continue;
    s.exercises = s.exercises.map(e => names.includes(e.name) && prog.exercises[e.name]
      ? progressionExercise(prog, e.name, w.week) : e);
  }
}

// Total-load e1RM of a loading string (bodyweight included), or null.
function totalE1rm(name, loading, rpe) {
  const bw = isBodyweightLoadedExercise(name);
  return parseLoading(loading, rpe, { bodyweight: bw, bodyweightKg: BODYWEIGHT_KG }).e1rm;
}

// ── Recalibration ──
// After a program session is saved, exercises logged ≥ ~1 RPE off plan are offered
// for rescaling; the athlete picks which (a bad day shouldn't move the whole block).
let recal = null;

function offerRecalibration(session) {
  const prog = program?.progression;
  const slot = prog && session.program?.id === program.id && programSlots().find(s => s.slot === session.program.slot);
  if (!slot) return;
  const week = slotWeek(slot.slot);
  const logged = new Map((session.exercises || []).map(e => [(e.name || '').toLowerCase().trim(), e]));
  const items = [];
  for (const p of slot.exercises) {
    const ex = prog.exercises[p.name], a = logged.get(p.name);
    if (!ex?.e1rm || !a?.rpe || !p.rpe || !isComputedEntry(prog.schemes[ex.scheme].weeks[week - 1])) continue;
    const plannedE1 = totalE1rm(p.name, p.loading, p.rpe), loggedE1 = totalE1rm(p.name, a.loading, a.rpe);
    if (!plannedE1 || !loggedE1) continue;
    const ratio = loggedE1 / plannedE1;
    if (Math.abs(ratio - 1) < 0.025) continue; // ≈ 1 RPE at 10 reps
    const bw = isBodyweightLoadedExercise(p.name) ? BODYWEIGHT_KG : 0;
    const e1rm = +((ex.e1rm + bw) * ratio - bw).toFixed(1);
    const next = programSlots().find(s => s.slot !== slot.slot && !s.skipped && !slotLog(s.slot) && s.exercises.some(e => e.name === p.name));
    const nextBefore = next?.exercises.find(e => e.name === p.name);
    const nextAfter = next && progressionExercise({ ...prog, exercises: { ...prog.exercises, [p.name]: { ...ex, e1rm } } }, p.name, slotWeek(next.slot));
    items.push({ name: p.name, planned: p, actual: a, ratio, e1rm, nextBefore, nextAfter });
  }
  if (!items.length) return;
  recal = items;
  document.getElementById('recal-body').innerHTML = `
    <div class="modal-header"><h3>Update the program?</h3>
      <button class="modal-close" onclick="closeRecal()" aria-label="Keep the plan">×</button></div>
    <p>These went differently from the plan. Tick the ones that reflect your real level to rescale them for the rest of the block. Leave a bad (or great) day unticked.</p>
    ${items.map((it, i) => `
      <label class="recal-row"><input type="checkbox" checked data-i="${i}">
        <span><strong>${esc(it.name)}</strong> · ${it.ratio > 1 ? 'easier' : 'harder'} than planned (e1RM ${it.ratio > 1 ? '+' : ''}${((it.ratio - 1) * 100).toFixed(0)}%)<br>
        planned ${esc(fmtEx(it.planned))} · did ${esc(fmtEx(it.actual))}
        ${it.nextBefore ? `<br>next: ${esc(fmtEx(it.nextBefore))} → ${esc(fmtEx(it.nextAfter))}` : ''}</span></label>`).join('')}
    <button class="btn btn-primary btn-full" onclick="applyRecal()">Update selected</button>
    <button class="btn btn-ghost btn-full" style="margin-top:8px" onclick="closeRecal()">Keep the plan</button>`;
  document.getElementById('recal-modal').classList.add('active');
}

function applyRecal() {
  const picked = [...document.querySelectorAll('#recal-body input:checked')].map(c => recal[+c.dataset.i]);
  picked.forEach(it => { program.progression.exercises[it.name].e1rm = it.e1rm; });
  if (picked.length) {
    rematerialize(picked.map(it => it.name));
    saveProgramLocally();
    selectProgramSlot(document.getElementById('program-slot').value);
    showToast(`Updated ${picked.map(it => it.name).join(', ')} for the rest of the block.`);
  }
  closeRecal();
}

function closeRecal() {
  document.getElementById('recal-modal').classList.remove('active');
  recal = null;
}

// Slot ids are assigned from position, so they're always unique.
function normalizeProgram(data) {
  const weeks = data?.weeks;
  if (!Array.isArray(weeks) || weeks.length !== PROGRAM_WEEKS)
    throw new Error(`Expected ${PROGRAM_WEEKS} weeks, got ${Array.isArray(weeks) ? weeks.length : 0}.`);
  return weeks.map((w, i) => ({
    week: i + 1,
    focus: w.focus || '',
    sessions: (w.sessions || []).map((s, j) => normalizeProgramSession(s, `w${i + 1}s${j + 1}`)),
  }));
}

// ── View switching ──

function renderProgram() {
  if (!programChat) {
    try { programChat = JSON.parse(localStorage.getItem(programDraftKey()) || 'null'); } catch(e) {}
    if (programChat) restoreProgramThread();
  }
  const view = programChat ? 'chat' : program ? (programEditing ? 'edit' : 'outline') : programSetupChosen ? 'setup' : 'welcome';
  ['welcome', 'setup', 'chat', 'outline', 'edit'].forEach(v =>
    document.getElementById('program-' + v).style.display = v === view ? '' : 'none');

  const subtitle = document.getElementById('program-subtitle');
  if (view === 'welcome') {
    subtitle.textContent = `Plan your next ${PROGRAM_WEEKS} weeks with the coach`;
    const hasHistory = frequentExercises(1).length > 0;
    document.getElementById('program-auto-btn').style.display = hasHistory ? '' : 'none';
    document.getElementById('program-welcome-text').textContent = hasHistory
      ? `Hi there! Looks like you haven't got a program yet. Since you've already logged training sessions, the coach can propose a ${PROGRAM_WEEKS}-week program based on your history. Or, if you prefer, select exercises and training goals from scratch. What would you like to do?`
      : `Hey there! Looks like you're new here. Click the button below to set up your ${PROGRAM_WEEKS}-week program together with the coach.`;
  } else if (view === 'setup') {
    subtitle.textContent = `Plan your next ${PROGRAM_WEEKS} weeks with the coach`;
    if (!document.getElementById('program-library-body').children.length) renderProgramSetup();
  } else if (view === 'chat') {
    subtitle.textContent = programChat.mode === 'adjust' ? 'Adjusting your program with the coach' : 'Planning with the coach';
  } else if (view === 'edit') {
    subtitle.textContent = 'Editing your program';
  } else {
    const slots = programSlots();
    const done = slots.filter(s => slotLog(s.slot)).length;
    subtitle.textContent = `Started ${program.created} · ${done}/${slots.length} sessions done`;
    const next = nextSlot();
    document.getElementById('program-next-btn').style.display = !next || slotWeek(next.slot) >= PROGRAM_WEEKS ? '' : 'none';
    renderProgramOutline();
  }
}

// ── Setup ──

// Resistance exercises of the current user, most sessions first.
function frequentExercises(n) {
  const counts = new Map();
  sessions
    .filter(s => (s.user || 'Cas') === currentUser && !CARDIO_TYPES.includes(s.type))
    .forEach(s => new Set((s.exercises || []).map(e => (e.name || '').toLowerCase().trim()).filter(Boolean))
      .forEach(name => counts.set(name, (counts.get(name) || 0) + 1)));
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name]) => name);
}

// The logged set group with the highest e1RM — same formula as the History
// progression chart, so for bodyweight-loaded exercises it's the added-weight
// equivalent. Prefers the last 12 weeks; null if no set has a numeric weight.
function bestSet(name) {
  const bodyweight = isBodyweightLoadedExercise(name);
  const mine = sessions.filter(s => (s.user || 'Cas') === currentUser);
  const scan = list => {
    let best = null;
    for (const s of list) for (const e of s.exercises || []) {
      if ((e.name || '').toLowerCase().trim() !== name) continue;
      const bodyweightKg = bodyweight ? nearestBodyweightKg(s.date) : 0;
      for (const part of (e.loading || '').split(',').map(p => p.trim()).filter(Boolean)) {
        if (detectRepMode(part) === 'duration') continue; // timed sets have no e1RM
        const { reps, e1rm } = parseLoading(part, e.rpe, { bodyweight, bodyweightKg });
        if (e1rm === null) continue;
        const value = bodyweight ? e1rm - bodyweightKg : e1rm;
        if (!best || value > best.e1rm)
          best = { reps, weight: +(part.match(/@\s*([\d.]+)/)?.[1] ?? 0), e1rm: value, date: s.date };
      }
    }
    return best;
  };
  const cutoff = Date.now() - TWELVE_WEEKS_MS;
  return scan(mine.filter(s => new Date(s.date).getTime() >= cutoff)) || scan(mine);
}

function fmtBest(name, reps, weight) {
  if (!reps && !weight) return 'no best yet';
  const w = isBodyweightLoadedExercise(name) ? (weight ? `BW+${weight}kg` : 'BW') : `${weight || 0}kg`;
  return `${reps || '?'} × ${w}`;
}

// Fills the setup form: the most frequent exercises as (unselected)
// suggestions, plus anything from `prev` (a deleted program's setup) selected
// with its goal and best restored.
function renderProgramSetup(prev = null) {
  document.getElementById('program-targets').innerHTML = '';
  const prevTargets = prev?.targets || [];
  const frequent = frequentExercises(10);
  // Previous targets that aren't frequent were picked from the library/search: removable
  prevTargets.filter(t => !frequent.includes(t.exercise))
    .forEach(t => addProgramTarget(t, { removable: true }));
  frequent.forEach(name => addProgramTarget({ exercise: name, ...prevTargets.find(t => t.exercise === name) },
    { selected: prevTargets.some(t => t.exercise === name) }));
  if (prev) {
    document.getElementById('program-spw').value = prev.sessionsPerWeek;
    document.getElementById('program-notes').value = prev.notes || '';
  }
  renderProgramLibrary();
  document.getElementById('program-library').open = !frequent.length;
  document.getElementById('program-no-history').style.display = frequent.length ? 'none' : '';
}

function renderProgramLibrary() {
  document.getElementById('program-library-body').innerHTML = Object.entries(EXERCISE_LIBRARY).map(([cat, names]) => `
    <div class="prog-lib-cat">${esc(cat)}</div>
    <div class="prog-lib-items">${names.map(n => `
      <label class="prog-lib-item"><input type="checkbox" data-name="${esc(n)}" onchange="onLibraryCheck(this)"> ${esc(n)}</label>`).join('')}
    </div>`).join('');
  syncLibraryChecks();
}

function targetRow(name) {
  return [...document.querySelectorAll('#program-targets .prog-target')].find(r => targetName(r) === name) || null;
}

// Selects the exercise's row, adding a removable one at the top if there's none.
function addOrSelectTarget(name) {
  name = name.toLowerCase().trim();
  if (!name) return;
  const row = targetRow(name);
  if (row) {
    row.classList.add('selected');
    row.querySelector('.prog-target-head input[type=checkbox]').checked = true;
  } else {
    addProgramTarget({ exercise: name }, { removable: true, prepend: true });
  }
  syncLibraryChecks();
}

function onLibraryCheck(cb) {
  if (cb.checked) { addOrSelectTarget(cb.dataset.name); return; }
  const row = targetRow(cb.dataset.name);
  if (row?.dataset.removable) row.remove();
  else if (row) { row.classList.remove('selected'); row.querySelector('.prog-target-head input[type=checkbox]').checked = false; }
  syncLibraryChecks();
}

function onTargetCheck(cb) {
  cb.closest('.prog-target').classList.toggle('selected', cb.checked);
  syncLibraryChecks();
}

function removeTarget(btn) {
  btn.closest('.prog-target').remove();
  syncLibraryChecks();
}

function syncLibraryChecks() {
  document.querySelectorAll('#program-library-body input[type=checkbox]').forEach(cb =>
    cb.checked = !!targetRow(cb.dataset.name)?.classList.contains('selected'));
}

// Search over the library, the shared exercise list and this user's log.
// A query with no exact match can be added as a custom exercise.
function onProgramSearch() {
  const input = document.getElementById('program-ex-search');
  const box = document.getElementById('program-search-results');
  const q = input.value.toLowerCase().trim();
  if (!q) { box.innerHTML = ''; return; }
  const all = [...new Set([...Object.values(EXERCISE_LIBRARY).flat(), ...knownExerciseNames()])];
  const matches = all.filter(n => n.includes(q))
    .sort((a, b) => a.indexOf(q) - b.indexOf(q) || a.localeCompare(b)).slice(0, 8);
  const items = matches.map(n => ({ name: n, label: esc(n) + (targetRow(n)?.classList.contains('selected') ? ' ✓' : '') }));
  if (!matches.includes(q)) items.push({ name: q, label: `+ add “${esc(q)}”` });
  box.innerHTML = `<div class="ex-suggestions">${items.map((it, i) =>
    `<div class="ex-suggestion${i === 0 ? ' active' : ''}" data-name="${esc(it.name)}" onmousedown="event.preventDefault();pickProgramSearch(this.dataset.name)">${it.label}</div>`).join('')}</div>`;
}

function onProgramSearchKey(e) {
  const items = [...document.querySelectorAll('#program-search-results .ex-suggestion')];
  if (e.key === 'Escape') { e.target.value = ''; onProgramSearch(); return; }
  if (!items.length) return;
  let i = items.findIndex(el => el.classList.contains('active'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    i = Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    items.forEach((el, j) => el.classList.toggle('active', j === i));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pickProgramSearch(items[Math.max(i, 0)].dataset.name);
  }
}

function pickProgramSearch(name) {
  addOrSelectTarget(name);
  const input = document.getElementById('program-ex-search');
  input.value = '';
  onProgramSearch();
  input.focus();
}

// One exercise row: include checkbox, goal chips, and a collapsible
// "current best" panel defaulting to the highest-e1RM logged set.
// Rows picked from the library/search are removable; suggestions are not.
function addProgramTarget(t, { selected = true, removable = false, prepend = false } = {}) {
  const best = t.best || bestSet(t.exercise);
  const row = document.createElement('div');
  row.className = 'prog-target' + (selected ? ' selected' : '');
  row.dataset.goal = t.goal || 'strength';
  if (removable) row.dataset.removable = '1';
  row.innerHTML = `
    <div class="prog-target-head">
      <label class="prog-target-check">
        <input type="checkbox"${selected ? ' checked' : ''} onchange="onTargetCheck(this)">
        <span class="prog-target-name">${esc(t.exercise)}</span>
      </label>
      <button type="button" class="prog-best-btn" onclick="this.closest('.prog-target').classList.toggle('best-open')"></button>
      ${removable ? `<button class="rm-btn" onclick="removeTarget(this)">×</button>` : ''}
    </div>
    <div class="prog-goals">${PROGRAM_GOALS.map(g =>
      `<button type="button" class="quick-btn" data-goal="${g.toLowerCase()}" onclick="setTargetGoal(this)">${g}</button>`).join('')}</div>
    <div class="prog-best-panel">
      <span class="prog-best-lbl">Current best</span>
      <select class="prog-best-reps" onchange="updateBestBtn(this)">${numOptions('Reps', 30)}</select>
      <span class="ex-x">×</span>
      <input type="number" class="prog-best-weight" min="0" step="0.5" placeholder="kg" oninput="updateBestBtn(this)">
      <span class="prog-best-src"></span>
    </div>`;
  document.getElementById('program-targets')[prepend ? 'prepend' : 'appendChild'](row);
  syncTargetGoal(row);
  setTargetBest(row, best);
}

function setTargetBest(row, best) {
  row.querySelector('.prog-best-reps').value = best?.reps ?? '';
  row.querySelector('.prog-best-weight').value = best ? best.weight : '';
  row.querySelector('.prog-best-src').textContent = best?.date ? `logged ${best.date}` : '';
  updateBestBtn(row);
}

function targetName(row) {
  return row.querySelector('.prog-target-name').textContent.trim().toLowerCase();
}

function updateBestBtn(el) {
  const row = el.closest('.prog-target');
  const reps = row.querySelector('.prog-best-reps').value;
  const weight = row.querySelector('.prog-best-weight').value;
  row.querySelector('.prog-best-btn').textContent = `${fmtBest(targetName(row), reps, weight)} ▾`;
}

function setTargetGoal(btn) {
  const row = btn.closest('.prog-target');
  row.dataset.goal = btn.dataset.goal;
  syncTargetGoal(row);
}

function syncTargetGoal(row) {
  row.querySelectorAll('.prog-goals .quick-btn').forEach(b => b.classList.toggle('active', b.dataset.goal === row.dataset.goal));
}

function getProgramSetup() {
  return {
    sessionsPerWeek: +document.getElementById('program-spw').value || 0,
    targets: [...document.querySelectorAll('#program-targets .prog-target.selected')].map(r => {
      const reps = +r.querySelector('.prog-best-reps').value;
      const weightStr = r.querySelector('.prog-best-weight').value;
      return {
        exercise: targetName(r),
        goal: r.dataset.goal,
        best: reps || weightStr !== '' ? { reps: reps || null, weight: +weightStr || 0 } : null,
      };
    }).filter(t => t.exercise),
    notes: document.getElementById('program-notes').value.trim(),
  };
}

function startProgramPlanning() {
  const setup = getProgramSetup();
  const status = document.getElementById('program-setup-status');
  if (!setup.targets.length) { status.textContent = 'Select at least one exercise.'; return; }
  if (setup.sessionsPerWeek < 1 || setup.sessionsPerWeek > 7) { status.textContent = 'Sessions per week must be 1–7.'; return; }
  status.textContent = '';

  const q = [
    `Let's build my ${PROGRAM_WEEKS}-week program.`,
    `Resistance sessions per week: ${setup.sessionsPerWeek}`,
    `Target exercises (goal; current best set):\n${setup.targets.map(t =>
      `- ${t.exercise} — ${t.goal}; ${t.best ? fmtBest(t.exercise, t.best.reps, t.best.weight) : 'no best known'}`).join('\n')}`,
    setup.notes ? `Other notes: ${setup.notes}` : '',
    'Propose a structure first.',
  ].filter(Boolean).join('\n\n');

  openProgramChat({ mode: 'create', setup, messages: [] });
  askProgramCoach(q);
}

function showProgramSetup(chosen) {
  programSetupChosen = chosen;
  renderProgram();
}

// Facts the model would otherwise have to dig out of the raw log, which is
// also in the system prompt.
function historySummary() {
  const mine = sessions.filter(s => (s.user || 'Cas') === currentUser && s.type !== 'Rest');
  const cutoff = Date.now() - TWELVE_WEEKS_MS;
  const recent = mine.filter(s => new Date(s.date).getTime() >= cutoff);
  const types = new Map();
  recent.forEach(s => types.set(s.type, (types.get(s.type) || 0) + 1));
  const exercises = frequentExercises(10).map(name => {
    const best = bestSet(name);
    const last = mine.filter(s => (s.exercises || []).some(e => (e.name || '').toLowerCase().trim() === name))
      .reduce((d, s) => s.date > d ? s.date : d, '');
    return `- ${name} — best ${best ? `${fmtBest(name, best.reps, best.weight)} (e1RM ${best.e1rm.toFixed(1)})` : 'unknown'}; last done ${last}`;
  });
  return [
    `Last 12 weeks: ${recent.length} sessions (~${(recent.length / 12).toFixed(1)}/week): ${[...types].map(([t, n]) => `${t} ${n}`).join(', ') || 'none'}`,
    `Most frequent exercises:\n${exercises.join('\n')}`,
  ].join('\n\n');
}

function startProgramFromHistory() {
  const q = [
    `Let's build my ${PROGRAM_WEEKS}-week program from my training history.`,
    historySummary(),
    'Infer my current split, training frequency and priorities from my log. Propose a structure first, and ask me about anything you can\'t infer (e.g. goals per exercise, sessions per week, schedule).',
  ].join('\n\n');
  openProgramChat({ mode: 'create', setup: null, messages: [] });
  askProgramCoach(q);
}

// Carryover: plan the next block from this one's template and how each exercise ended.
function startNextBlock() {
  const prog = program.progression;
  const latest = new Map(); // name → e1RM (added-weight equivalent) from the block's most recent logged set
  for (const s of [...programSlots()].reverse()) {
    const log = slotLog(s.slot);
    for (const e of log?.exercises || []) {
      const name = (e.name || '').toLowerCase().trim();
      const total = e.rpe && totalE1rm(name, e.loading, e.rpe);
      if (total && !latest.has(name)) latest.set(name, total - (isBodyweightLoadedExercise(name) ? BODYWEIGHT_KG : 0));
    }
  }
  const names = prog ? Object.keys(prog.exercises) : [...new Set(programSlots().flatMap(s => s.exercises.map(e => e.name)))];
  const rows = names.map(n => {
    const start = prog?.exercises[n]?.e1rm;
    const end = latest.get(n);
    return `- ${n}: start e1RM ${start ? start.toFixed(1) : 'n/a'} → end ${end ? end.toFixed(1) : 'not logged'}`;
  });
  const done = programSlots().filter(s => slotLog(s.slot)).length;
  const q = [
    `My ${PROGRAM_WEEKS}-week block (started ${program.created}) is finishing: ${done}/${programSlots().length} sessions done. Let's plan the next block.`,
    prog ? `Previous template (keep the sessions and days unless something should change):\n${JSON.stringify({ schemes: prog.schemes, sessions: prog.sessions })}` : '',
    `Per exercise, e1RM at the start of the block and from its last logged set:\n${rows.join('\n')}`,
    'Start each exercise from its end-of-block e1RM (or a sensible value if it was not logged). Propose the structure and any changes first.',
  ].filter(Boolean).join('\n\n');
  openProgramChat({ mode: 'create', setup: program.setup, messages: [] });
  askProgramCoach(q);
}

// ── Chat ──

function openProgramChat(chat, placeholder = '') {
  programChat = chat;
  document.getElementById('program-thread').innerHTML =
    placeholder ? `<p class="ai-placeholder">${placeholder}</p>` : '';
  renderProgram();
}

function startProgramAdjust() {
  programEditing = false;
  openProgramChat({ mode: 'adjust', messages: [] },
    "Describe what to change, e.g. “my knee flared up — lower squat volume for the next three weeks”. The coach sees your adherence and every deviation from the plan.");
}

function closeProgramChat() {
  if (programChat?.mode === 'create' && !confirm('Discard this planning conversation?')) return;
  programChat = null;
  localStorage.removeItem(programDraftKey());
  renderProgram();
}

function restoreProgramThread() {
  const thread = document.getElementById('program-thread');
  thread.innerHTML = '';
  programChat.messages.forEach(m => {
    if (m.role === 'user') appendChatBubble(thread, 'user', m.content);
    else renderProgramReply(appendChatBubble(thread, 'assistant', ''), m.content);
  });
}

// Every .md/.json in users/{User}/, with the files the app keeps live in memory
// swapped for their current (possibly not-yet-synced) state.
async function userDirText() {
  const files = { ...(await loadUserFiles()) };
  files['log.json'] = JSON.stringify(sessions.filter(s => (s.user || 'Cas') === currentUser));
  files['loading_lookup.json'] = JSON.stringify(lookup);
  if (bodyweightLog.length) files['bodyweight.json'] = JSON.stringify(bodyweightLog);
  if (userContextMd) files['user-context.md'] = userContextMd;
  return `USER DIRECTORY users/${currentUser}/\n\n` +
    Object.entries(files).map(([name, text]) => `### ${name}\n${text}`).join('\n\n');
}

function programStatusText() {
  const slots = programSlots();
  const done = slots.filter(s => slotLog(s.slot)).length;
  const skipped = slots.filter(s => s.skipped && !slotLog(s.slot)).length;
  const weeksIn = Math.max(1, Math.ceil((Date.now() - new Date(program.created)) / (7 * 864e5)));
  const recent = sessions.filter(s => (s.user || 'Cas') === currentUser && s.date >= new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10));
  const lifting = recent.filter(s => (s.exercises || []).length).length;
  const lines = [
    `CURRENT PROGRAM (created ${program.created}, now ~week ${weeksIn} by calendar)`,
    `Setup: ${JSON.stringify(program.setup)}`,
    `Adherence: ${done}/${slots.length} sessions done, ${skipped} skipped, next is ${nextSlot()?.slot || 'none'}. Last 4 weeks: ${lifting} resistance sessions (~${(lifting / 4).toFixed(1)}/week) and ${recent.length - lifting} other sessions.`,
    ...(program.progression ? [`Progression (weights below are computed from this): ${JSON.stringify({ schemes: program.progression.schemes, exercises: program.progression.exercises })}`] : []),
  ];
  for (const w of program.weeks) {
    lines.push(`Week ${w.week}${w.focus ? ' — ' + w.focus : ''}`);
    for (const s of w.sessions) {
      const log = slotLog(s.slot);
      lines.push(`  ${s.slot}${s.day ? ' ' + s.day : ''} ${s.label} (${s.type}) [${log ? 'done ' + log.date : s.skipped ? 'skipped' : 'planned'}]`);
      for (const r of slotRows(s)) {
        const name = (r.planned || r.actual).name;
        const note = r.planned?.note ? ` — ${r.planned.note}` : '';
        if (r.kind === 'changed') lines.push(`    ${name}: planned ${fmtEx(r.planned)} → did ${fmtEx(r.actual)}`);
        else if (r.kind === 'missing') lines.push(`    ${name}: planned ${fmtEx(r.planned)} → NOT DONE`);
        else if (r.kind === 'added') lines.push(`    + ${name}: ${fmtEx(r.actual)} (not planned)`);
        else lines.push(`    ${name}: ${fmtEx(r.planned)}${note}`);
      }
    }
  }
  return lines.join('\n');
}

async function programSystemPrompt() {
  const adjust = programChat.mode === 'adjust';
  return [
    { type: 'text', text: [coreInstructions || SYSTEM_PROMPT_FALLBACK, adjust ? PROGRAM_ADJUST_INSTRUCTIONS : PROGRAM_INSTRUCTIONS].join('\n\n---\n\n') },
    { type: 'text', text: await userDirText(), cache_control: { type: 'ephemeral' } },
    ...(adjust && program ? [{ type: 'text', text: programStatusText() }] : []),
  ];
}

async function askProgramCoach(q) {
  const input = document.getElementById('program-q');
  q = q || input.value.trim();
  if (!q || !programChat) return;
  input.value = '';
  const btn = document.getElementById('program-btn');
  btn.disabled = true;

  const thread = document.getElementById('program-thread');
  thread.querySelector('.ai-placeholder')?.remove();
  appendChatBubble(thread, 'user', q);
  const div = appendChatBubble(thread, 'assistant');
  programChat.messages.push({ role: 'user', content: q });

  try {
    // A full 12-week program is ~6–8k output tokens, hence the larger budget.
    const text = await callCoach({ system: await programSystemPrompt(), messages: programChat.messages, maxTokens: 16000 });
    programChat.messages.push({ role: 'assistant', content: text });
    localStorage.setItem(programDraftKey(), JSON.stringify(programChat));
    renderProgramReply(div, text);
  } catch(e) {
    programChat.messages.pop();
    div.textContent = e.message === 'session-expired' ? '' : 'Error: ' + e.message;
  }
  btn.disabled = false;
  div.scrollIntoView({ behavior: 'smooth', block: 'end' });
}

const PROGRAM_BLOCK_RE = /```(program|program-update)\n([\s\S]*?)\n```/g;

// Renders a reply with its program blocks replaced by a collapsible preview and
// a Save/Apply button, instead of a wall of JSON.
function renderProgramReply(div, text) {
  div.innerHTML = marked.parse(text.replace(PROGRAM_BLOCK_RE, ''));
  const blocks = [...text.matchAll(PROGRAM_BLOCK_RE)];
  const warn = msg => div.insertAdjacentHTML('beforeend', `<p class="prog-warn">${esc(msg)}</p>`);

  for (const [, kind, json] of blocks) {
    let data;
    try { data = JSON.parse(json); } catch(e) { warn(`Couldn't parse the ${kind} block (${e.message}). Ask the coach to output it again.`); continue; }

    if (kind === 'program') {
      let weeks, progression = null;
      try {
        // Template format (app computes weights) or the older explicit week-by-week format
        if (data.schemes) {
          progression = normalizeProgression(data);
          weeks = expandProgression(progression, (data.weeks || []).map(w => w.focus));
        } else weeks = normalizeProgram(data);
      } catch(e) { warn(e.message + ' Ask the coach to fix it.'); continue; }
      div.insertAdjacentHTML('beforeend', `<div class="prog-preview">${weeksHtml(weeks, { preview: true })}</div>`);
      addReplyButton(div, '✓ Save program', () => saveNewProgram(weeks, progression));
    } else {
      if (!program) { warn('There is no active program to update.'); continue; }
      const exUpdates = data.exercises && program.progression ? data.exercises : {};
      if (!Array.isArray(data.sessions) && !Object.keys(exUpdates).length) { warn('The update has no sessions or exercises. Ask the coach to fix it.'); continue; }
      let updates;
      try { updates = (data.sessions || []).map(s => normalizeProgramSession(s, s.slot)); } catch(e) { warn(e.message); continue; }
      const exHtml = Object.entries(exUpdates).map(([n, e]) => {
        const cur = program.progression.exercises[n.toLowerCase().trim()];
        return `<div class="prog-ex"><span class="prog-ex-name">${esc(n)}</span><span class="prog-ex-load">${cur ? '' : 'unknown exercise · '}${Object.entries(e).map(([k, v]) => `${esc(k)}: ${esc(cur?.[k] ?? '—')} → ${esc(v)}`).join(', ')}</span></div>`;
      }).join('');
      div.insertAdjacentHTML('beforeend', `<div class="prog-preview">${exHtml}${updates.map(s => sessionHtml(s, { preview: true })).join('')}</div>`);
      addReplyButton(div, '↻ Apply changes', btn => { btn.textContent = applyProgramUpdate(updates, data.weeks || [], exUpdates); });
    }
  }
  if (!blocks.length && /```program/.test(text))
    warn('The program block looks cut off. Ask the coach to output it again, more compactly.');
}

function addReplyButton(div, label, onClick) {
  const btn = document.createElement('button');
  btn.className = 'btn btn-secondary';
  btn.style.marginTop = '12px';
  btn.textContent = label;
  btn.onclick = () => { btn.disabled = true; onClick(btn); };
  div.appendChild(btn);
}

function saveNewProgram(weeks, progression = null) {
  program = {
    id: Date.now(),
    created: new Date().toISOString().split('T')[0],
    setup: programChat?.setup || program?.setup || null,
    ...(progression ? { progression } : {}),
    weeks,
  };
  saveProgramLocally();
  programChat = null;
  programSetupChosen = false; // a later delete shows the welcome card again
  localStorage.removeItem(programDraftKey());
  selectProgramSlot(nextSlot()?.slot || '');
  renderProgram();
}

// Replaces planned sessions only; done/skipped/unknown slots are left alone.
function applyProgramUpdate(updates, weekUpdates, exUpdates = {}) {
  // Anchor changes first, so explicit session replacements below still win.
  const prog = program.progression;
  const changed = Object.entries(exUpdates).map(([raw, e]) => {
    const name = raw.toLowerCase().trim(), cur = prog?.exercises[name];
    if (!cur) return null;
    if (+e.e1rm > 0 && cur.e1rm) cur.e1rm = +e.e1rm;
    if (+e.step > 0 && cur.e1rm) cur.step = +e.step;
    if (+e.max > 0 && cur.e1rm) cur.max = +e.max;
    if (prog.schemes[e.scheme] && (!prog.schemes[e.scheme].weeks.some(isComputedEntry) || cur.e1rm)) cur.scheme = e.scheme;
    if (typeof e.note === 'string') cur.note = e.note;
    return name;
  }).filter(Boolean);
  if (changed.length) rematerialize(changed);

  const bySlot = new Map(programSlots().map(s => [s.slot, s]));
  const ignored = [];
  let applied = changed.length;
  for (const u of updates) {
    const cur = bySlot.get(u.slot);
    if (!cur || cur.skipped || slotLog(u.slot)) { ignored.push(u.slot); continue; }
    Object.assign(cur, u);
    applied++;
  }
  for (const w of weekUpdates) {
    const wk = program.weeks.find(x => x.week === w.week);
    if (wk && typeof w.focus === 'string') wk.focus = w.focus;
  }
  saveProgramLocally();
  const selected = document.getElementById('program-slot').value;
  if (updates.some(u => u.slot === selected)) selectProgramSlot(selected);
  else renderProgramBanner(selected);
  return `✓ Applied ${applied} change${applied === 1 ? '' : 's'}${ignored.length ? ` (ignored ${ignored.join(', ')}: done, skipped or unknown)` : ''}`;
}

// ── Outline ──

function devRowHtml(r) {
  const name = esc((r.planned || r.actual).name);
  const note = r.planned?.note ? `<div class="prog-ex-note">${esc(r.planned.note)}</div>` : '';
  if (r.kind === 'changed')
    return `<div class="prog-ex dev"><span class="prog-ex-name">${name}</span><span class="prog-ex-load"><s>${esc(fmtEx(r.planned))}</s> → ${esc(fmtEx(r.actual))}</span>${note}</div>`;
  if (r.kind === 'missing')
    return `<div class="prog-ex dev missing"><span class="prog-ex-name">${name}</span><span class="prog-ex-load"><s>${esc(fmtEx(r.planned))}</s> not done</span>${note}</div>`;
  if (r.kind === 'added')
    return `<div class="prog-ex dev added"><span class="prog-ex-name">+ ${name}</span><span class="prog-ex-load">${esc(fmtEx(r.actual))} · not planned</span></div>`;
  return `<div class="prog-ex"><span class="prog-ex-name">${name}</span><span class="prog-ex-load">${esc(fmtEx(r.planned))}</span>${note}</div>`;
}

function sessionHtml(s, { preview = false, next = null } = {}) {
  const log = preview ? null : slotLog(s.slot);
  const status = preview ? 'planned' : log ? 'done' : s.skipped ? 'skipped' : next?.slot === s.slot ? 'next' : 'planned';
  const rows = preview ? s.exercises.map(p => ({ kind: 'planned', planned: p })) : slotRows(s);
  const devs = rows.filter(r => r.kind !== 'same' && r.kind !== 'planned').length;
  const badge = { done: `✓ ${log?.date}`, skipped: '– skipped', next: '→ next', planned: '' }[status]
    + (devs ? ` · ${devs} Δ` : '');
  const actions = preview || log ? '' : `
    <div class="prog-actions">
      <button class="btn btn-ghost" onclick="toggleSkip('${s.slot}')">${s.skipped ? 'Unskip' : 'Skip'}</button>
      ${s.skipped ? '' : `<button class="btn btn-ghost" onclick="logProgramSlot('${s.slot}')">Log this →</button>`}
    </div>`;
  return `
    <details class="prog-session prog-${status}">
      <summary><span>${esc(slotLabel(s))} <span class="prog-type">${esc(s.type)}</span></span><span class="prog-status${devs ? ' has-dev' : ''}">${badge}</span></summary>
      <div class="prog-ex-list">${rows.map(devRowHtml).join('') || '<div class="prog-ex-note">No exercises.</div>'}</div>
      ${actions}
    </details>`;
}

function weeksHtml(weeks, { preview = false } = {}) {
  const next = preview ? null : nextSlot();
  const openWeek = next ? slotWeek(next.slot) : null;
  return weeks.map(w => {
    const count = preview
      ? `${w.sessions.length} sessions`
      : `${w.sessions.filter(s => slotLog(s.slot)).length}/${w.sessions.length}`;
    return `
    <details class="prog-week"${w.week === openWeek ? ' open' : ''}>
      <summary><span>Week ${w.week}${w.focus ? ` · ${esc(w.focus)}` : ''}</span><span class="prog-count">${count}</span></summary>
      ${w.sessions.map(s => sessionHtml(s, { preview, next })).join('')}
    </details>`;
  }).join('');
}

function renderProgramOutline() {
  document.getElementById('program-weeks').innerHTML = weeksHtml(program.weeks);
}

function toggleSkip(slot) {
  const s = programSlots().find(x => x.slot === slot);
  if (!s || slotLog(slot)) return;
  s.skipped = !s.skipped;
  saveProgramLocally();
  const selected = document.getElementById('program-slot').value;
  if (s.skipped && selected === slot) selectProgramSlot(nextSlot()?.slot || '');
  else renderProgramBanner(selected);
  renderProgram();
}

// ── Manual edit ──

function setProgramEditing(on) {
  programEditing = on;
  if (on) {
    const openWeek = nextSlot() ? slotWeek(nextSlot().slot) : null;
    const root = document.getElementById('program-edit-weeks');
    root.innerHTML = program.weeks.map(w => editWeekHtml(w, w.week === openWeek)).join('');
    root.querySelectorAll('.pe-name').forEach(wireEditExName);
  }
  renderProgram();
}

function editWeekHtml(w, open) {
  return `
    <details class="prog-week" data-week="${w.week}"${open ? ' open' : ''}>
      <summary><span>Week ${w.week}${w.focus ? ` · ${esc(w.focus)}` : ''}</span></summary>
      <div class="prog-edit-body">
        <input type="text" class="pe-focus" placeholder="Week focus" value="${esc(w.focus)}">
        ${w.sessions.map(editSessionHtml).join('')}
      </div>
    </details>`;
}

// Done and skipped slots are shown but not editable, matching applyProgramUpdate().
function editSessionHtml(s) {
  const log = slotLog(s.slot);
  if (log || s.skipped)
    return `<div class="prog-edit-session locked"><span>${esc(slotLabel(s))}</span><span class="prog-status">${log ? '✓ ' + log.date : '– skipped'}</span></div>`;
  return `
    <div class="prog-edit-session" data-slot="${s.slot}">
      <div class="prog-edit-head">
        <span class="prog-type">${esc(slotLabel({ slot: s.slot }))}</span>
        <input type="text" class="pe-label" placeholder="Label" value="${esc(s.label)}">
        <select class="pe-type">${PROGRAM_TYPES.map(t => `<option${t === s.type ? ' selected' : ''}>${t}</option>`).join('')}</select>
      </div>
      <div class="pe-exercises">${s.exercises.map(editExHtml).join('')}</div>
      <button type="button" class="btn btn-ghost" onclick="addEditEx(this)">+ Exercise</button>
    </div>`;
}

function editExHtml(e = {}) {
  return `
    <div class="prog-edit-ex">
      <div class="pe-name-wrap"><input type="text" class="pe-name" placeholder="Exercise" value="${esc(e.name)}" autocomplete="off"></div>
      <input type="text" class="pe-loading" placeholder="3x8@60kg" value="${esc(e.loading)}">
      <input type="text" class="pe-rpe" placeholder="RPE" value="${esc(e.rpe)}">
      <button type="button" class="rm-btn" onclick="this.parentElement.remove()">×</button>
      <input type="text" class="pe-note" placeholder="Note (optional)" value="${esc(e.note)}">
    </div>`;
}

function addEditEx(btn) {
  btn.previousElementSibling.insertAdjacentHTML('beforeend', editExHtml());
  const input = btn.previousElementSibling.lastElementChild.querySelector('.pe-name');
  wireEditExName(input);
  input.focus();
}

// Picking a name fills an empty loading/RPE from the last time it was logged.
function wireEditExName(input) {
  wireExerciseAutocomplete(input, () => {
    const last = findLastExerciseData(input.value);
    const row = input.closest('.prog-edit-ex');
    if (!last) return;
    if (!row.querySelector('.pe-loading').value) row.querySelector('.pe-loading').value = last.loading || '';
    if (!row.querySelector('.pe-rpe').value) row.querySelector('.pe-rpe').value = last.rpe || '';
  });
}

function saveProgramEdits() {
  const root = document.getElementById('program-edit-weeks');
  const val = (el, sel) => el.querySelector(sel).value.trim();
  const updates = [...root.querySelectorAll('.prog-edit-session[data-slot]')].map(el => normalizeProgramSession({
    label: val(el, '.pe-label'),
    type: val(el, '.pe-type'),
    exercises: [...el.querySelectorAll('.prog-edit-ex')].map(r => ({
      name: val(r, '.pe-name'), loading: val(r, '.pe-loading'), rpe: val(r, '.pe-rpe'), note: val(r, '.pe-note'),
    })),
  }, el.dataset.slot));
  const weekUpdates = [...root.querySelectorAll('.prog-week')].map(w => ({ week: +w.dataset.week, focus: val(w, '.pe-focus') }));
  showToast(applyProgramUpdate(updates, weekUpdates));
  setProgramEditing(false);
}

function logProgramSlot(slot) {
  showPage('log');
  selectProgramSlot(slot);
}

// Two confirmations: a dialog, then typing DELETE. Logged sessions keep their
// program tag but no longer count toward anything.
function deleteProgram() {
  if (!confirm('Delete the current program? Logged sessions are kept, but the plan and its progress tracking are removed.')) return;
  if ((prompt('This cannot be undone from the app. Type DELETE to confirm.') || '').trim().toUpperCase() !== 'DELETE') {
    showToast('Program not deleted.');
    return;
  }
  const prevSetup = program.setup;
  program = null;
  saveProgramLocally();
  selectProgramSlot('');
  renderProgramSetup(prevSetup);
  renderProgram();
  showToast('Program deleted.');
}

// ── Log tab integration ──

// Options: "Off-program" first so it's easy to find, then every open (not done, not skipped) slot.
function renderProgramBanner(selected) {
  const banner = document.getElementById('program-banner');
  const select = document.getElementById('program-slot');
  const open = programSlots().filter(s => !s.skipped && !slotLog(s.slot));
  if (!open.length) {
    banner.style.display = 'none';
    select.innerHTML = '';
    return;
  }
  banner.style.display = '';
  select.innerHTML = '<option value="">Off-program</option><option disabled>──────────</option>'
    + open.map(s => `<option value="${s.slot}">${esc(slotLabel(s))}</option>`).join('');
  select.value = open.some(s => s.slot === selected) ? selected : '';
  const s = open.find(x => x.slot === select.value);
  const notes = s ? s.exercises.filter(e => e.note).map(e => `<div><strong>${esc(e.name)}:</strong> ${esc(e.note)}</div>`).join('') : '';
  document.getElementById('program-slot-notes').innerHTML = notes;
  document.getElementById('program-skip-btn').style.display = s ? '' : 'none';
}

// Points the log form at a program slot (pre-filling the planned session), or
// at "Off-program" ('') which falls back to the usual last-session pre-fill.
function selectProgramSlot(slot) {
  renderProgramBanner(slot);
  const s = programSlots().find(x => x.slot === slot && !x.skipped && !slotLog(x.slot));
  if (!s) { onTypeChange(); return; }
  document.getElementById('session-type').value = s.type;
  onTypeChange();
  document.getElementById('exercises').innerHTML = '';
  exCount = 0;
  (s.exercises.length ? s.exercises : [{}]).forEach(e => addExercise({ name: e.name, loading: e.loading, rpe: e.rpe }));
}

function onProgramSlotChange() {
  selectProgramSlot(document.getElementById('program-slot').value);
}

// Changing the type by hand means this isn't the planned session.
function onSessionTypeSelect() {
  if (document.getElementById('program-banner').style.display !== 'none') renderProgramBanner('');
  onTypeChange();
}

function skipSelectedSlot() {
  const slot = document.getElementById('program-slot').value;
  if (!slot) return;
  toggleSkip(slot);
}
