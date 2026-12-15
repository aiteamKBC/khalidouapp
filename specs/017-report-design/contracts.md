# Spec 017: Assessment report redesign — shared contract

Design and layout only, plus bugs A1–A4. No change to scores, marking,
permissions, what the AI is given, or which data appears.

## Assets (agent B) — `app/services/report_assets.py`
Files in `backend/app/templates/reports/assets/`:
- `fonts/Inter-Regular.ttf`, `Inter-SemiBold.ttf`, `Inter-Bold.ttf` (static
  instances cut from the app's `InterVariable.woff2`), `Tajawal-Regular.ttf`,
  `Tajawal-Medium.ttf`, `Tajawal-Bold.ttf` (copied from
  `frontend/admin-dashboard/public/fonts`), with `Inter-LICENSE.txt` and
  `Tajawal-LICENSE.txt` (SIL OFL).
- `logo.png`: `frontend/admin-dashboard/public/admin/khaliduo-logo.png` with
  transparent margins cropped, at least 600 px wide. No SVG exists.

API (pure file reads, cached with functools.lru_cache):
- `font_face_css() -> str`: `@font-face` rules with `src: url(data:font/ttf;base64,...)`
  for families "Report Sans" (Inter 400/600/700) and "Report Arabic"
  (Tajawal 400/500/700, `unicode-range` Arabic blocks U+0600-06FF,
  U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF).
- `logo_data_uri() -> str`: `data:image/png;base64,...`.
Template font stack: `"Report Sans", "Report Arabic", sans-serif`; Arabic
blocks use `"Report Arabic", "Report Sans"`. Numbers: `font-variant-numeric:
tabular-nums`.

## Page anchors (lead's template; agent C's tests)
No visible or hidden marker text anywhere (no ⟦ ⟧). Element ids only;
WeasyPrint turns ids into PDF named destinations.
- `summary-start` (first element of page 1), `summary-end` (last element of the
  summary section).
- `sheet-<attempt_id[:8]>`: the title band of each answer sheet.
- `start-q-<attempt_id[:8]>-<n>` / `end-q-<attempt_id[:8]>-<n>`: first and last
  element inside each question card.
- `start-row-<attempt_id[:8]>` / `end-row-<attempt_id[:8]>`: an overview table
  row (C2, later).
- `start-ai` / `end-ai`: the AI panel.
Tests read named destinations with pypdf (`reader.named_destinations` +
`get_destination_page_number`); the renderer keeps using `page.anchors`.

## AI text (agent A) — `app/domain/assessments/report_ai.py`
- Never shorten AI text and never add "…". `fit_words` and trimming go.
- The prompt keeps the limits (overview 70 words, 3 points x 25, next step 40).
- A reply up to 1.5x a limit is accepted whole. Beyond 1.5x it is refused and
  retried with the reason (same retry path as numbers / refused words).
- More than 3 points: refused and retried with the reason (never dropped).
- Layout handles overflow (lead): spacing, then font down to 9.5pt, then the
  summary continues on page 2.

## Statuses (template tokens)
correct `#17795a` / tint `#e2f3ea`, icon ✓; wrong `#a8223f` / `#fbe3e7`, ✗;
not answered `#5f5a73` / `#eeedf2`, –; marked by a person `#2f5aa8` / `#e4ecfa`,
✎. Brand: plum `#2e2355`, plum-2 `#412c6f`, pink `#9d145e`, ink `#1c1636`,
muted `#6f6790`, line `#e4ddf0`.
