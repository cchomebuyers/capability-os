# Capability OS — Product Specification v1.3 (Evidence-Based)

A personal operating system that measures lifelong capability. Answers one question every month: **"Am I more capable than I was last month?"**

**v1.1 core change: there is no manual XP logging anywhere in the system.** All XP is computed by scanning evidence sources. Governing rule: *if it didn't leave an artifact, it didn't happen.*

**v1.2 additions:** identity statements, votes framing, mastery stages (Novice→Steward), North Star constitution, Becoming Timeline, Reflection Engine, skill retirement, and the append-only text guarantee. Skill trees and scored capacity metrics were evaluated and rejected (see §9).

**v1.3 additions:** Philosophy Charter + feature gate, seasonal Drift Review (juxtaposition, not judgment), Annual Letter with authority guardrails, exploring-status skills. Composite life scores and exploration XP were evaluated and rejected (§9).

Written for implementation by Claude Code with minimal ambiguity.

---

## 1. Design Philosophy (constraints, not suggestions)

1. **Reward compounding, not completion.** Consistency multiplies XP; isolated effort earns base rate.
2. **Evidence only.** XP is derived from artifacts the system can verify: files, database rows, commits, timestamped photos. The user never taps "+XP".
3. **Inputs earn XP; outcomes get recorded.** Revenue and deals live on a separate scoreboard, auto-filled where possible. XP is only for actions the user controls.
4. **No hours, only artifacts.** Time-based metrics are removed entirely. An hour that produced nothing verifiable earns nothing.
5. **No daily streaks.** Consistency is measured in rolling weekly windows. Missing one day never destroys anything.
6. **Levels never reset. Momentum decays.** History is permanent; recency is earned.
7. **The core loop is weekly.** Daily interaction ≈ zero (evidence accrues on its own). The ritual happens Sunday. The payoff view is monthly.
8. **Hygiene is the single honor-system exception** — permitted because it can only gate XP downward, never create it.
9. **The system never editorializes.** No adjectives, no praise, no generated traits. It states falsifiable facts with numbers and time windows; the user supplies the meaning.
10. **All written text is append-only and sacred.** Audits, constitution versions, Life entries, and annotations may never be deleted by any migration, redesign, or feature. XP is scaffolding; the record is the product.
11. **Skills die; the system survives.** Every skill and adapter is assumed mortal. Retirement is graduation, not failure.

### 1.1 Philosophy Charter (governs all future changes)

Capability is the engine. Character is the constraint. Direction is the steering wheel. Meaning is the destination. These three factors are never combined into a score — the relationship is stated in words, never math.

**Feature gate** — every proposed feature must pass most of these, or it does not ship:
1. Does this make capability more visible?
2. Does this reinforce evidence over opinion?
3. Does this avoid Goodhart's Law?
4. Will this still matter in 30 years?
5. Does this increase clarity without increasing complexity?
6. Does this preserve trust (never lie, never flatter, never manipulate)?
7. Does this help tell the story of becoming?
8. Does this reduce drift?
9. Does this preserve humanity rather than turning life into a game?

This charter is versioned like the constitution: changes append, never overwrite.

---

## 2. Structure

### 2.1 Scored Pillars (XP + levels)

**BUILDER**
| Skill | Evidence source | Unit |
|---|---|---|
| `systems` | Git commits in configured repos | commit (capped, see 4.2) |
| `ai_skills` | New/modified skill files, agents, prompt files in configured paths | file |
| `outreach` | New rows in CRM `outreach`/`messages` table | row |
| `sales_reps` | New rows in CRM `offers`/`calls`/`negotiations` tables | row |
| `marketing` | Ads created (Meta adapter) OR creative files added to `assets/shipped/` | ad / file |
| `writing` | Markdown files in `vault/` with `type: writing` and `status: final` | file |

**SCHOLAR**
| Skill | Evidence source | Unit |
|---|---|---|
| `notes` | New file in `vault/` with `type: note` | file |
| `reflection` | New file in `vault/` with `type: reflection` | file |
| `mental_models` | New file with `type: model` AND a non-empty `applied:` field describing one real use | file |
| `applied_knowledge` | New file with `type: applied` linking a prior note to a real action taken | file |

Reading has no standalone XP. Reading only manifests as notes — which is the point.

**BODY**
| Skill | Evidence source | Unit |
|---|---|---|
| `strength` / `cardio` / `mobility` / `sport` | Timestamped photo (see §4.2 photos) | session |

### 2.2 Hygiene (no XP — gates the multiplier; honor-system, weekly)

Reconciled once during Sunday review (not daily): sleep ≥7h (5/7 days), protein (5/7), hydration (5/7), stretch/recovery (2/wk), dental (6/7).
`hygieneScore` = fraction of targets met (0.0–1.0). Hygiene can only reduce effective XP (see 3.2), never boost it. If review is skipped, gate is capped at 0.75 for the following week.

### 2.3 Character (weekly audit — minimal numbers)

- `promises`: created with description + due date. **On the due date the system asks: kept or broken?** The user answers a question the system raised — never volunteers points. Ratio displayed; never converts to XP or multipliers.
- `hard_conversations`: event log, one line each. Count displayed.
- Weekly written audit, 3 fixed prompts, stored forever: (1) Where was I patient or kind — and where wasn't I? (2) What did I avoid that I shouldn't have? (3) Did my actions match what I say I value?
- **Discipline Index** (display only): average momentum across all skills. Discipline is measured passively, never logged.

### 2.4 Life (never scored)

Timeline/scrapbook: `relationships`, `family`, `friends`, `dating`, `travel`, `nature`, `creativity`, `music`. Entry = date + one line + optional photo. No counts, no comparisons, no numbers rendered anywhere on this screen (enforced at component level). Weekly review asks: "Did I actually live this week, or only progress?"

### 2.5 Outcomes Scoreboard (recorded, not earned)

Auto-filled where adapters exist (Shopify orders, deals table in CRM); manual milestone entries allowed here only (revenue events, deals assigned, sites sold, PRs, bloodwork). Trophy wall + cumulative counters. No XP ever.

---

## 3. XP Mechanics

### 3.1 Base XP (fixed; config-file editable, never per-event editable)

| Evidence event | Base XP |
|---|---|
| Qualifying commit | 10 |
| AI skill/agent file | 20 |
| Outreach row | 2 |
| Sales rep row | 15 |
| Ad shipped / creative file | 15 |
| Writing (final) | 25 |
| Note | 10 |
| Reflection | 10 |
| Mental model (with application) | 30 |
| Applied knowledge | 40 |
| Verified workout session | 15 |
| Contribution (vault `type: contribution`) | 40 |

### 3.2 Momentum Multiplier (the compounding engine)

Per skill:
```
activeWeeks = weeks (of last 6) with ≥1 evidence event in this skill
momentum    = 1.0 + 0.25 × activeWeeks           // 1.0 – 2.5
hygieneGate = 0.5 + 0.5 × hygieneScoreLastWeek   // 0.5 – 1.0
effectiveXP = round(baseXP × momentum × hygieneGate)
```
Momentum is displayed prominently per skill ("🔥 2.25x — 5 of last 6 weeks"). Decay is shown, not hidden.

### 3.3 Levels (nonlinear, permanent)

```
xpToReachLevel(n) = round(100 × n^1.6)   // cumulative per skill
```
Pillar level: same curve on the pillar's total XP with a 3× coefficient. Levels never decrease or reset.

### 3.4 Compound Bonuses (auto-detected)

- **Consistency window**: ≥3 evidence events/week in one skill for 5 consecutive weeks → bonus = 10 × base XP; re-armable after 1-week cooldown.
- **Volume milestones** (lifetime units per skill): 100 / 250 / 500 / 1,000 / 2,500 → bonus = 25 × tier index.

### 3.5 Mastery Stages (replaces milestone titles)

Per skill, stage is derived — never chosen:
| Stage | Requirement |
|---|---|
| Novice | Level 1–4 |
| Apprentice | Level 5–9 |
| Practitioner | Level 10–19 |
| Craftsman | Level 20–29 |
| Professional | Level 30–39 |
| Expert | Level 40–49 |
| Master | Level 50+ |
| **Teacher** | Master + ≥3 `contribution` evidence events (see below) |
| **Steward** | Teacher + ≥1 contribution artifact still active/in use ≥1 year after creation |

`contribution` is a new evidence type, not volume: a person mentored (with their outcome noted), teaching published (file/URL artifact), a system other people run. Contribution events are logged via a vault file `type: contribution` with required `skill:` (which skill the contribution belongs to) and `evidence:` (link/description) fields, capped at 2/month; they earn 40 base XP to the named skill. Teacher and Steward cannot be reached by accumulation — only by contribution. This is deliberate: the ladder ends pointing outward.

### 3.6 Seasons (annual, no reset)

Season closes yearly: generated one-page report (per-pillar growth, milestones, audit themes, Life highlights). Levels carry over. User sets 1–3 focus skills — visual marker only, no XP boost. Season close also prompts (never forces) a North Star constitution review (§7.2) and offers skill retirement (§7.6) for any skill inactive ≥26 weeks.

---

## 4. Ingestion Engine (the heart of the system)

### 4.1 Architecture

A scanner runs on app open + nightly (cron/launchd). Each source implements one adapter interface:

```ts
interface EvidenceAdapter {
  id: string;                          // 'git', 'crm', 'vault', 'photos', 'meta', 'shopify'
  scan(since: string): EvidenceEvent[]; // idempotent; returns events after cursor
}
interface EvidenceEvent {
  adapterId: string;
  skillId: string;
  externalId: string;   // commit hash, row id, file path+mtime hash, photo sha256
  ts: string;           // event time (commit time, row created_at, EXIF time)
  meta: object;
}
```
Events are inserted with `UNIQUE(adapterId, externalId)` — rescans are always safe. XP is computed at insert using that week's momentum/gate and stored immutably.

### 4.2 Adapters — v1 (ship these)

**git** — configured repo paths; `git log --since=<cursor>`. Qualifying commit rules: non-merge, ≥1 file changed, message ≥10 chars. **Cap: 3 qualifying commits per repo per day** (anti-spam). Repos map to `systems` by default; paths matching configured globs (e.g. `skills/**`, `prompts/**`) map to `ai_skills`.

**crm** — read-only connection to the wholesaling CRM SQLite file. Config maps tables/status columns → skills (e.g., `outreach` rows → outreach; `offers` rows → sales_reps). Cursor = max rowid/created_at per table.

**vault** — watches `vault/` inside this project. Files are markdown with frontmatter:
```yaml
---
type: note | reflection | model | applied | writing | contribution
created: 2026-07-12
applied: "Used inversion to kill the commodity brokering idea"   # required for type: model
status: final                                                     # required for type: writing
---
```
Rules: min body length 200 chars (no empty-file farming); **cap 5 scored vault files/day**; edits don't re-score (externalId = path + first-seen hash). The app includes a minimal in-app editor that writes these files, but any editor works — it's just a folder of markdown, portable forever.

**photos** — inbox folder `evidence/photos/` + in-app upload. Verification: (1) EXIF `DateTimeOriginal` must be same calendar day as the session being claimed; missing EXIF → rejected with reason shown; (2) SHA-256 dedupe against all prior photos; (3) max 1 session per Body skill per day. On ingest, user picks which of the 4 Body skills it was (the single surviving human input, and it's a classification, not a quantity). Photos display in the skill history as a visual training log.

### 4.3 Adapters — v1.1 (stub the interface, build later)

**meta** — Marketing API token; ads created → `marketing`; spend/results → context on Outcomes.
**shopify** — Admin API token; orders → Outcomes automatically.
Until then: creative files dropped in `assets/shipped/` count for marketing; outcomes entered manually on the Outcomes screen only.

---

## 5. Screens

**Today** — identity line (user-authored, edited weekly); then **Today's Votes**: evidence events render as they arrive, framed as votes ("2 votes for Builder"). Rules: pillars with no votes today render nothing — no zeros, no greyed slots, no empty placeholders (empty-state pressure is banned at component level); the aggregate counter is weekly ("votes this week"), never a daily target. Below: six tiles — BUILDER/SCHOLAR/BODY (level + stage + momentum flame), CHARACTER (promise ratio + due-today prompts), LIFE (days since last entry), OUTCOMES (latest). Evidence ticker: "Scanned 22:00 — 3 commits, 2 CRM rows, 1 note." **No log buttons. No task list.**

**Skill Detail** — level + stage + progress, 6-week momentum grid, lifetime volume + next milestone, 12-week chart, evidence history (with photos for Body), identity statements for this skill (§7.1).

**Weekly Review (Sunday, ~5 min)** — (1) auto summary: XP by pillar, momentum shifts, bonuses; (2) hygiene reconciliation; (3) character audit + any promises due; (4) Life question + entries; (5) next week's focus intention. Skipping caps hygieneGate at 0.75.

**Monthly Delta** — this month vs last: XP/pillar, active weeks, milestones, promise ratio. One templated sentence per pillar: "More/Less/Same capable: [evidence]." No praise adjectives — enforced by template.

**Outcomes** — trophy wall, cumulative counters, manual milestone form (only manual entry point in the app).

**Life Timeline** — reverse-chron scrapbook. Zero numerals rendered.

**Becoming Timeline** — the biography view (§7.3): chapters, regime changes, retirements, constitution versions, annotations.

**North Star** — the constitution (§7.2): current version + full version history, edit = new version. Linked from settings/menu, referenced by no other screen.

**Drift Review** — seasonal two-pane juxtaposition (§7.7); appears in the menu only during a season-close window.

**Record** — retired skills trophy case (§7.6) + annual reports + Annual Letters (§7.8).

---

## 6. Data Model (SQLite)

```sql
CREATE TABLE skills (
  id TEXT PRIMARY KEY, pillar TEXT NOT NULL, name TEXT NOT NULL,
  unit TEXT NOT NULL, base_xp INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',   -- active|exploring|retired
  retired_ts TEXT
);

CREATE TABLE evidence_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  adapter_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  skill_id TEXT REFERENCES skills(id),
  ts TEXT NOT NULL,
  base_xp INTEGER NOT NULL,
  momentum REAL NOT NULL,
  hygiene_gate REAL NOT NULL,
  effective_xp INTEGER NOT NULL,
  meta TEXT,                          -- JSON
  UNIQUE(adapter_id, external_id)
);

CREATE TABLE adapter_cursors (adapter_id TEXT PRIMARY KEY, cursor TEXT NOT NULL);

CREATE TABLE photos (
  sha256 TEXT PRIMARY KEY, path TEXT NOT NULL,
  exif_date TEXT NOT NULL, skill_id TEXT NOT NULL, ingested_ts TEXT NOT NULL
);

CREATE TABLE hygiene_weeks (
  week_start TEXT NOT NULL, item TEXT NOT NULL, met INTEGER NOT NULL,
  PRIMARY KEY (week_start, item)
);

CREATE TABLE promises (
  id INTEGER PRIMARY KEY AUTOINCREMENT, made_ts TEXT NOT NULL,
  description TEXT NOT NULL, due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'  -- open|kept|broken
);

CREATE TABLE character_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  kind TEXT NOT NULL, note TEXT
);

CREATE TABLE weekly_reviews (
  week_start TEXT PRIMARY KEY,
  audit_q1 TEXT, audit_q2 TEXT, audit_q3 TEXT,
  life_answer TEXT, focus_intention TEXT, completed_ts TEXT
);

CREATE TABLE life_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  category TEXT NOT NULL, note TEXT NOT NULL, photo_path TEXT
);

CREATE TABLE outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  kind TEXT NOT NULL, value REAL, note TEXT, source TEXT DEFAULT 'manual'
);

CREATE TABLE milestones_awarded (
  id INTEGER PRIMARY KEY AUTOINCREMENT, skill_id TEXT NOT NULL,
  kind TEXT NOT NULL, awarded_ts TEXT NOT NULL, bonus_xp INTEGER NOT NULL
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
-- identity_sentence, season_start, focus_skills(json), repo_paths(json),
-- crm_db_path, vault_path, photo_inbox_path, timezone

-- v1.2+ additions

CREATE TABLE constitution_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  q_become TEXT, q_why TEXT, q_life TEXT, q_principles TEXT
);  -- append-only

CREATE TABLE timeline_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL,
  kind TEXT NOT NULL,   -- milestone|stage|regime_change|crossover|season|retirement|annotation|constitution
  ref_id INTEGER, template_text TEXT NOT NULL
);

CREATE TABLE timeline_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, text TEXT NOT NULL
);  -- append-only

CREATE TABLE reflections (
  id INTEGER PRIMARY KEY AUTOINCREMENT, period TEXT NOT NULL,  -- 2027-03 | season-2027
  observation TEXT NOT NULL, evidence_ids TEXT NOT NULL,       -- JSON array
  weeks_of_data INTEGER NOT NULL
);

CREATE TABLE drift_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, season TEXT NOT NULL,
  constitution_version_id INTEGER NOT NULL,
  evidence_snapshot TEXT NOT NULL,      -- JSON: vote shares, momentum deltas, life categories
  user_answer TEXT NOT NULL             -- "Does this match?" — user's words
);  -- append-only

CREATE TABLE annual_letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT, year INTEGER NOT NULL,
  user_reflection TEXT NOT NULL,        -- written first, always displayed first
  letter TEXT,                          -- NULL if validation failed 3x
  citations TEXT,                       -- JSON: claim → evidence ids
  validated INTEGER NOT NULL DEFAULT 0
);  -- append-only

CREATE TABLE letter_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, letter_id INTEGER NOT NULL,
  ts TEXT NOT NULL, text TEXT NOT NULL
);  -- append-only
```

Levels, momentum, pillar totals: always computed from `evidence_events` at read time (cache with invalidation allowed). No mutable "current XP" field exists — the system is auditable end to end.

---

## 7. Lifelong Features

### 7.1 Identity Statements (not traits)

Per skill and per pillar, the system renders **statements of record**: falsifiable sentences with a number and a time window, recomputed on every scan, losable when no longer true. Generated from a fixed template grammar — adjectives are structurally impossible:
- `Shipped {skill} evidence in {n} of the last {window} weeks`
- `Lifetime: {volume} {unit}` / `Longest gap this year: {days} days`
- `Current momentum held ≥{x}x for {weeks} weeks`
- `{n} promises kept of {m} due this year`
Never rendered: character adjectives ("consistent", "disciplined", "persistent") or any praise vocabulary. A statement that stops being true disappears silently. Statements appear on Skill Detail, pillar tiles (one each, highest-signal), and the annual report.

### 7.2 North Star (personal constitution)

One screen, user-written, four fixed prompts: Who am I trying to become? Why does capability matter? What kind of life am I building? Which principles don't change even when goals do?
- **Versioned append-only**: every edit creates a new version with timestamp; all prior versions readable forever, diffable side by side.
- Review prompted once per season only. No other screen references it; it is an anchor, not a widget.

### 7.3 Becoming Timeline

Reverse-chron biography interleaving: milestone/stage awards; auto-detected **regime changes** (weekly evidence rate for a skill sustained ≥2× or ≤0.5× its prior 12-week average, for ≥12 weeks — marked only after the hold, never predictively); pillar crossovers (total XP order changes); season boundaries + report links; constitution versions; retirements; user annotations (free text, append-only). Language rule: chapter markers are factual template sentences ("Builder weekly rate doubled in March 2027 and held"), zero narrative adjectives. The user's own words (audits, annotations, Life entries shown inline where the user opts them in) carry the story.

### 7.4 Reflection Engine

Runs monthly and at season close (local Claude API call over the SQLite data). Emits **observations, never advice, never causal claims**:
- Minimum data: no single-skill pattern under 8 weeks of data; no cross-pillar or lagged correlation under 16 weeks.
- Template: "{observation with numbers}. Based on {n} weeks / {n} events." Every observation links to the evidence rows behind it (auditable).
- Correlation stated as co-occurrence ("in the 4 weeks following travel entries, Builder evidence averaged 40% lower") — the user draws conclusions.
- Includes derived **capacity observations** (never scored, never XP): learning speed = median days from `note` → linked `applied` file; adaptability = median weeks for momentum to recover ≥2.0x after dropping below 1.5x; resilience = hygiene + audit completion rate during top-decile output weeks.
- Hard bans: praise vocabulary, predictions, recommendations phrased as imperatives, any insight without a linked evidence set.

### 7.5 Votes semantics

"Vote" is the display name for an evidence event on the Today screen. No new mechanics; framing only. Enforced copy rule: the UI never renders "missed", "streak", "0 votes", or daily targets.

### 7.6 Skill & Adapter Retirement

`skills.status: active | exploring | retired`. Retiring a skill: freezes level/stage/volume permanently, keeps all evidence and identity statements in history, adds a Timeline chapter ("Retired: outreach — Practitioner, 2,400 lifetime, 2026–2029"), removes it from Today/active views and momentum math. Retired skills render in a "Record" section — a trophy case, not a graveyard. Reactivation allowed (momentum restarts at 1.0; level resumes where frozen). Season close suggests retirement for skills inactive ≥26 weeks; never automatic. Adapters retire the same way (source archived, events kept).

### 7.7 Drift Review (seasonal — juxtaposition, not judgment)

Once per season, one screen, two panes:
- **Left**: current constitution version, verbatim.
- **Right**: the season's evidence distribution — vote share per pillar/skill, what grew, what went quiet (momentum drops, retired/inactive skills), Life entry categories present and absent, promises kept/broken.
Below, one question: **"Does this match?"** — answered by the user in free text, append-only, added to the Timeline as a chapter.
Hard rules: the system computes and displays; it never states whether alignment exists, never flags "misalignment", never colors panes as good/bad. Stated limitation (shown in-app, small print): *this review can only see measured drift; drift that leaves no evidence will not appear here.*

### 7.8 Annual Letter

Generated once per year at season close, from: constitution versions, Timeline, weekly audits, reflections, Life entries, evidence aggregates, milestones. Tone target: an honest mentor's written observation of a year.
Authority guardrails (all enforced, not aspirational):
1. **User writes first.** The letter is not generated until the user's own annual reflection (free text) is saved. The letter never anchors self-assessment.
2. **Citations required.** Every claim links to evidence rows / review entries / timeline events. A claim without a citation fails validation.
3. **Validator bans**: praise vocabulary, predictions, prescriptions/imperatives, comparisons to other people, and any sentence about the user's worth. A letter failing validation is regenerated; after 3 failures, no letter that year (absence over corruption).
4. **Ends in questions.** The final section must be 2–4 questions derived from the evidence, no conclusions.
5. **Annotatable.** The user may append disagreements; annotations are stored with the letter permanently. The letter is a document in the record, not a verdict on it.
Storage: append-only, alongside the user's own reflection, which is always displayed first.

### 7.9 Exploring Skills (wonder sandbox)

Skills may be created with `status: exploring`: evidence accrues and is kept forever, but the skill has **no milestones, no stages, no momentum display, no identity statements, and does not appear in delta views or vote counts**. A private room the scoreboard can't see. The user may promote it to `active` at any time (history carries over; momentum starts fresh at 1.0) or delete the skill shell (evidence rows are kept, orphan-tagged). Nothing in the UI ever suggests promoting, and exploring skills never trigger review prompts. Wonder is protected primarily by absence: no exploration XP, no discovery quests, no novelty bonuses — ever.

## 8. Anti-Corruption Rules (enforce in code)

1. No endpoint, screen, or CLI command can insert an `evidence_events` row except adapters.
2. Daily caps: 3 commits/repo, 5 vault files, 1 photo per Body skill. Capped events are stored with `effective_xp = 0` and shown greyed (visible, worthless).
3. Life screen renders no numeric aggregates.
4. Character data never feeds any multiplier or XP.
5. Hygiene multiplies at ≤1.0 only.
6. Monthly Delta sentences come from evidence-slot templates; no praise vocabulary.
7. Photos without valid EXIF are rejected loudly with the reason.
8. Identity statements and Timeline markers come only from the template grammar; no free-text generation paths into them.
9. Append-only tables (`weekly_reviews`, `constitution_versions`, `life_entries`, `timeline_annotations`, `drift_reviews`, `annual_letters`, `letter_annotations`): no UPDATE/DELETE statements exist in the codebase for these tables (typo-fix window of 24h implemented as superseding append, original kept).
10. Today screen components cannot render zero-states for votes (lint-level ban on the pattern).
11. Reflection Engine output failing template validation is dropped, not shown.
12. Annual Letter generation is blocked until the user's own reflection is saved; letters failing the validator 3× are recorded as absent.
13. Drift Review renders no alignment verdicts, flags, or good/bad colorings — display and question only.
14. Exploring skills are excluded from vote counts, deltas, prompts, and identity statements at query level.

---

## 9. Rejected Features — evaluated and permanently declined (v1.2 & v1.3 reviews)

- **Auto-generated identity traits (adjectives)**: praise vocabulary violates the editorializing ban; stale adjectives make the dashboard lie. Replaced by identity statements (§7.1).
- **Skill trees**: adapters cannot auto-classify evidence into sub-skills; manual tagging = manual logging by the back door; empty branches are guilt interfaces. Rule for the future: hierarchy may only grow where an evidence source auto-classifies (e.g., a CRM `offer_type` column splits `sales_reps` for free).
- **Scored capacity metrics** (focus endurance, stress tolerance, decision quality as numbers): Goodhart — scoring the proxy corrupts it; most would require self-report. The inferable subset survives as Reflection Engine observations only (§7.4).
- **Daily vote targets / zero-state displays**: reintroduces streak pressure. Banned at component level.
- **Composite Capability × Direction × Character score**: the ultimate Goodhart machine — a single optimizable "life score" requiring the system to judge character and direction. The relationship stays in words (§1.1).
- **Exploration XP / discovery bonuses**: gamifying curiosity kills it. Wonder is protected by absence (§7.9).
- **System-judged drift/alignment verdicts**: alignment judgment is editorializing about meaning. Juxtaposition only; the user answers.

## 10. Implementation Notes

- **Local-first, single user, zero dependencies.** Node ≥22 with built-in `node:sqlite` (verified working) + `node:http` server + vanilla HTML/JS/CSS frontend. No npm install, no build step, no framework churn over decades. The project folder (SQLite file + vault/ + evidence/photos/ + code) = the entire system; back up by copying one directory. Must still open in 2056.
- Timezone: America/Toronto; weeks start Monday.
- Scanner: on app launch + nightly scheduled job (launchd on macOS); manual "Rescan" button allowed (idempotent).
- Charts calm: no confetti, no sounds, no CDN dependencies. Only allowed juice: momentum flames, stage cards.
- Every screen useful on day 1 with zero data (empty states designed as invitations to act, not guilt).
- Export: one-click JSON dump + Markdown annual report.

### 10.1 Build Order (implement in phases; each phase works standalone)

1. **Engine**: schema init + seed skills, XP math (momentum, gate, levels, stages, caps, milestones), adapter interface + cursor/dedupe logic. Unit-test the math against §3 formulas before any UI.
2. **git + vault adapters** — dashboard becomes real off existing repos and a fresh vault folder on day one.
3. **Today screen** (identity line, votes, tiles, ticker) + Skill Detail.
4. **Weekly Review flow** + hygiene + promises + Life entries.
5. **photos adapter** (EXIF check, hash dedupe) + Body skills.
6. **crm adapter** (config-driven table→skill mapping; requires the CRM's actual schema).
7. **Monthly Delta, Outcomes, identity statements.**
8. **Timeline, North Star, Record, Drift Review** — after ≥1 month of real data.
9. **Reflection Engine + Annual Letter** — last; they need months of data to say anything true, and the letter validator must be built and tested before the first letter is ever generated.

## 11. Open Questions for v1.4 (do not build yet)

- Meta/Shopify adapters live (API tokens).
- Wearable import for sleep → would remove the last honor-system item.
- "Capability résumé" export: lifetime volumes + stages + contribution artifacts as a shareable one-pager.
- Contribution evidence verification (external links, mentee confirmations) once Teacher stage is within reach.
