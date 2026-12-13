# 013 — Employee assessments: specification

Status: planning finished by the owner on 12 December 2026. This file is the agreed
behaviour. `plan.md` holds the architecture, build waves and agent split.
`development-plan-prompts.md` holds the AI prompts. Recruitment is out of scope.

This feature revives and extends the deferred HCI module inside Khaliduo. It
supersedes the HCI administration deferral of 11 December for the screens listed
here only; do not restore the old `/workspace` or `/hci` admin UI as it was.

## 1. Two tracks

### Track A — controlled exams
Technical, management and other specialised exams, plus the reasoning papers.

1. Exams are optional. The employee opens the exam catalogue in his Khaliduo app
   and requests an exam he is eligible for.
2. Approval is two-step: team leader first, then HR. A team with no team leader
   skips straight to HR. HR can also assign an exam directly to anyone,
   including a team leader.
3. On HR approval a code is generated and shown to HR only. The code is one-use,
   valid 15 minutes from the moment HR reveals it, and bound to that employee
   and that exam.
4. There is no slot booking. HR fetches the employee when an exam device is free.
5. Exams open only on a registered exam device. HR manages the list (Device 1,
   2, 3 ...) and can add, rename and disable devices. The shared test account
   works on registered devices and nowhere else; nobody is given its password.
   Enforce the device on the server (a device credential issued at
   registration), never by a secret URL or password alone.
6. At the device the employee enters his own Khaliduo email and password, then
   the code. Only the approved exam opens. Answers are stored against his own
   employee record.
7. Supervision and phone removal happen in the room. No proctoring feature.
8. The timer never pauses. Answers autosave. At the deadline the saved answers
   are submitted automatically. HR can reset an attempt with a written reason.
9. One attempt per approval. Every attempt is kept.
10. A fully auto-scored exam releases its result automatically on submit. An
    exam with a human-marked part waits for the marker.
11. The employee's own tracker will show idle while he is at the exam device.
    Add no tracker logic for this: he explains it through the existing idle
    request and HR approves as today.

### Track B — open assessments
Personal questionnaires, conduct papers, the monthly staff survey and the
wellbeing check-in. Taken in the Khaliduo app on the employee's own device.

- Personal questionnaires and conduct papers are assigned to all current
  employees at once. Questionnaire results are stored on the employee's profile.
- Monthly staff survey (JS, PEOU, PU, TI, OJ, SS, HRE as one survey): opens on
  the 10th for seven days. No name or employee ID is stored with the answers.
  A separate yes/no "answered this month" per employee prevents double
  answers and lets reminders stop. Stating the team is optional for the
  respondent; without it the response counts company-wide only.
- There is NO minimum response count. Results are shown for any group, even
  from one response (owner decision; remove the existing 7-person rule for this
  survey). The survey notice must say no name or ID is stored, and must not
  promise that answers can never be recognised in a small team.
- Monthly check-in on the 20th for seven days: PSY, RCL, CPC confidential;
  MWB (wellbeing) optional and private. PCO every three months. BFT once.
- Tracker screenshots pause while the survey or the wellbeing check-in is open.
  They continue during everything else.

### Phase 2 (not in this build)
Workplace English (ENG: listening, writing, speaking), supervised interviews
and in-person exams.

## 2. Subjects, levels, pass mark
- A test may belong to a subject and carry a level 1-6 (Python 1-6, AI 1-6 ...).
- Existing single papers can be labelled with a level (the current Python paper
  can become Python level 1).
- An employee must pass level N before he can request level N+1.
- Default pass mark 8 out of 10, editable per exam.
- HR or team leaders write the levels.

## 3. Roles and access
"Role" means the employee's team in Khaliduo (team_members). Admin accounts
(general_admin, hr, team_owner) only decide who can open admin screens.

| Capability | Employee | Team leader (own teams) | HR / General Admin |
| --- | --- | --- | --- |
| Take assessments, request exams | yes | yes (as employee) | yes (as employee) |
| See own score, section scores, pass / not yet, feedback | yes | yes | yes |
| See correct answers | never | never | yes |
| See team members' exam scores | no | own teams only | all |
| See personal questionnaire answers of others | no | no | yes |
| First approval of exam requests | no | own teams | n/a |
| Second approval, code, direct assign, attempt reset | no | no | yes |
| Create tests | no | yes | yes |
| Edit a test | no | only tests he wrote | any |
| Copy any test in the bank | no | yes | yes |
| View answer keys | no | only while his own test is a draft | all |
| Be assigned a test he wrote | - | never (server-enforced) | - |
| Manage exam devices, team-to-paper mapping, schedules | no | no | yes |
| Write development criteria | no | own teams | all |

One shared test bank. New or imported tests land as a draft, are previewed
exactly as an employee would see them, then published. Any edit to a published
test creates a new version; started attempts keep their version.

Which team receives which papers is a setting HR manages in the system. Do not
hard-code team names. Seed suggestion only:

| Team | Conduct | Reasoning | Specialist |
| --- | --- | --- | --- |
| AI Team | COC-AI | COG-AI | AGT-01, AWS-01, DBA-01, PYS-01 |
| Coaches Team | COC-COACH | COG-COACH | APM-01..05, PCP-01..04 |
| Quality Team | COC-QUALITY | COG-QUALITY | - |
| Creative Design Team | COC-MEDIA | COG-MEDIA | MKT-01, MKT-02 |
| Enrollment Team | COC-COMPLIANCE | COG-COMPLIANCE | CMP-01, CMP-02 |
| Engagement Team | COC-OTHERS | COG-OTHERS | MKT-03 |
| Business Analysis, Accountant, HR | COC-OTHERS | COG-OTHERS | - |

## 4. Results, retention, notifications
- Employee view: 0-10 score, per-section scores, feedback, and pass / not yet
  for levelled exams. Never the correct answers.
- Answers and results are kept until HR or an admin deletes them. Remove
  automatic purge for this feature.
- Notifications through the desktop app, the portal notification list and
  email. Survey reminders must not reveal who has or has not answered beyond
  the participation flag.

## 5. Authoring and import (in this build)
- Editor for HR and team leaders: title, code, subject, level, target teams,
  track (exam device / own device), time limit, pass mark, languages, marker.
- Question types: single choice A-D, typed numeric answer (exact, fraction,
  two decimals), 1-10 scale with worded anchors and N/A, free text, a shared
  passage for several questions, images on a question or option, and tables
  inside a question (new).
- Import: Excel/CSV template; Word in the KBC layout; copy from another test.
  Every import produces a draft plus a list of problems found. No AI extraction.
- Languages: English and Arabic per question where the source has both. The
  employee picks one language per attempt.

## 6. AI development plan
- The application generates the plan by calling OpenAI with a backend-only API
  key supplied by the owner.
- One-month plan per employee, built from passed levels, scores and exams not
  yet taken. Runs on the 1st of each month, after each exam result, and on
  demand by the team leader.
- The development criteria are free text written like a prompt and injected
  into the system prompt. Each team leader writes his team's criteria; a
  default ships for testing. See `development-plan-prompts.md`.
- The draft goes to the team leader, who may edit it; then the employee and HR
  see it. The employee chooses Arabic, English, or both shown together.
- Never send the model: exam questions, answer keys, individual answers,
  survey or wellbeing data, questionnaire answers, or any tracker data.

## 7. Screens

Employee (Khaliduo app / employee portal)
- E1 My assessments: open now, my requests, latest results.
- E2 Exam catalogue: subjects and levels shown as passed / available / locked.
- E3 Request an exam.  E4 My requests with status and decline reason.
- E5 Open assessment player (questionnaires, conduct, survey, wellbeing).
- E6 My results and level progress.  E7 My development plan.
- E8 Private support (wellbeing, workplace support options).

Exam device (shared test account, registered devices only)
- X1 Sign in (employee email + password).  X2 Enter code.
- X3 Confirm identity, exam, level, time, rules, language.
- X4 Exam: countdown, one question at a time, question grid with answered /
  unanswered / flagged, images, tables, numeric box, pinned passage, saved state.
- X5 Review and submit.  X6 Finished: no score shown, automatic sign-out to X1.
- Full screen, no copy or paste, nothing left on the device after sign-out, a
  second employee can never land in the previous session.

Team leader (admin web, own teams)
- L1 Exam requests.  L2 Team results grid (members x subjects/levels).
- L3 Test bank.  L4 Test editor with preview.  L5 Import.
- L6 Development criteria with "test on an employee", and team plans.

HR (admin web, company)
- H1 Exam requests and direct assign.  H2 Codes and sessions, attempt reset.
- H3 Exam devices.  H4 Test bank, subjects and levels.  H5 Editor + answer keys.
- H6 Import.  H7 Marking and release (human-marked parts).
- H8 Open assessment schedule and survey response counts.
- H9 Results for all employees + an Assessments tab on the employee profile.
- H10 Survey insights by team and company, with action owner and due date.
- H11 Access and team-to-paper mapping.

## 8. Content
51 assessments exist as Word files (35 tests, 16 questionnaires, 1,125 prompts).
The database holds 20 of them as drafts; nothing is published or assigned. The
owner's local copy is at `D:\Downloads\KBC Human Capital Intelligence System`
(outside Git). Answer keys live in subfolders named
"Assessor Materials - Restrict Access" and must never be committed, logged or
placed in a public bundle. All source papers are marked pilot / unvalidated.
