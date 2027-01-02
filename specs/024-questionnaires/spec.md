# Spec 024: questionnaire schedules, monthly insights, personal analysis

Owner request of 30 December 2026. Branch `feat/024-questionnaires`, from `origin/main` (778a0ed9).
Shapes and names are in `contracts.md`. (Two older branches also use the number 024 for HR
connection work; this directory is the only `specs/024-*`.)

## Why

On 29 December 2026 fifteen questionnaires went to all staff one test at a time, through 16
"once" rules (one test got two by a double save). Survey insights reads only the anonymous
survey, which production does not use, so the named answers have no screen. The tracker lists
questionnaires as due but shows no result of them.

## Two families (a setting per test)

| Family | Group | Tests migrated |
| --- | --- | --- |
| About the company | | JS, TI, OJ, SS, HRE, PEOU, PU |
| About the person | profile | BFT, RIA30 (RIA), ASP, PCO |
| About the person | check-in | PSY, RCL, CPC, WELLBEING (MWB) |

HR changes a test's family in its settings. After the migration no code decides a family from a
test's code. "Never sent to the AI" is a second per-test setting (`ai_excluded`), on for
well-being and turnover intention. For those two HR cannot switch it off, and a copy keeps it.

## Phases and acceptance

1. **Schedules and bulk assign.** Named schedules over the existing rule engine; month calendar
   with questions per person per week; no hardcoded 20th to 27th window; bulk assign with
   "publish the ready ones", refusals listed and the rest delivered, duplicates skipped and
   reported, double-save guard; well-being care details recorded by HR; People tab works for
   instruments labelled anonymous that were delivered with names (HR and General Admin only).
2. **Monthly snapshots.** Sealed scores per person, test and month with the team at that time and
   quality flags; company and team figures; freeze at month end; primary-team screen; backfill.
3. **Company insights.** Source choice; trend, heat map, spread, participation, movers,
   same-people change, small-group label, actions, AI reading of aggregates; averages only.
4. **Own results.** One backend source for portal, tracker and the HR tab; trends, statistics,
   profile, AI personal analysis against HR-editable criteria.
5. **Team analysis.** Mix of traits, check-in trends, AI team summary, comparisons.
6. **Monthly report.** One PDF per month, nobody named. Phase 8 adds a second one with names, for HR and General Admin only, and every questionnaire to both (contracts.md, "Detailed report").
7. **AI marking fallback** and an "AI features" status block.

## Rules that hold in every phase

- Leaders: own tests, own teams, never Everyone; never questionnaire scores, insights, team
  analysis, the personal analysis or its criteria. HR and General Admin only.
- Nobody archived, deleted or not hired is assigned or counted.
- An employee reads only his own data; no colleague, team or company figure on his side.
- No answer key, no item answer shown back. Topic scores only.
- The AI never receives a name, email, phone, code, id, raw answer, tracker, attendance or pay
  data, and never any score of an `ai_excluded` test. Prompts and replies are never logged.
- Tracking and screenshots are never slowed, blocked or stopped by any of this [R09].

## Decisions taken while designing

| Point | Decision | Why |
| --- | --- | --- |
| "Once" December rules and later schedules | A plain once rule covers only the month it was delivered in | Otherwise December would block every later schedule of the same test |
| An unanswered earlier copy is still open when a schedule opens | The person keeps that one copy; the new grant links to it | "Never twice": two identical papers would be due |
| A non-repeating test inside a repeating schedule | One grant per person for the schedule's life, at the first window that reaches him | New hires still get it once |
| Low / middle / high of a decimal score | Rounded half up to a whole number on a 1 to 10 scale, then 1-4, 5-7, 8-10; other scales are mapped to 1-10 first | Bands were given as whole numbers |
| Month of an answer | The month it was submitted in, company timezone | A period is a calendar month |
| Well-being in HR views | Follows the existing `hci.wellbeing.view` grant (also in team check-in trends) | "Keep every existing limit"; a team of one would expose one person |
| Saved language "both" | Two texts, English and Arabic | It is an existing saved choice |

## Not in scope

No deploy, merge, installer build or production migration. Making the company tests anonymous is
prepared for (aggregates hold no person reference) but not switched on.
