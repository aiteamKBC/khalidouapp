# Accessibility design and verification record

**Target:** WCAG 2.2 AA. **Claim:** no conformance claim has been made.
**Review date:** 8 December 2026. **Scope:** this standalone fictional prototype.
Checks do not establish accessibility of the existing React application.

## Design requirements

Normal text should reach at least 4.5:1 contrast; large text at least 3:1. This
proposal uses the 4.5:1 threshold for its checked text pairs regardless of size.
Ratios are evaluated before rounding. See [W3C Contrast Minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

Meaningful control boundaries and state indicators should reach 3:1 against
adjacent colors. The subtle card border is decorative, while inputs use a stronger
dedicated boundary. See [W3C Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).

Use visible keyboard focus, retained until focus moves, and ensure headers,
dialogs and notices do not fully cover focused controls. The proposal uses a
3px outline with a 3px offset, rose on light surfaces and white in the sidebar.
See [W3C Focus Visible](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)
and [Focus Not Obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html).

Aim for 44×44px targets for comfortable operation. This is a product target;
WCAG 2.2 AA's minimum target criterion uses 24×24px with exceptions. See
[W3C Target Size Minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).

Content should reflow at a 320 CSS px width without losing information or
functionality. Actual zoom still needs checking, in addition to narrow-viewport
tests. See [W3C Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html).

Use real labels, semantic headings/landmarks, native controls and appropriate
component patterns. Status words accompany color. Avoid hover-only information,
auto-dismissed essential errors, flashing or continuous animation. Respect reduced
motion. Arabic questionnaire content receives local language/direction metadata;
English navigation and visual test figures retain their correct orientation.

## Checked contrast pairs

Calculated from the exact HEX values in `tokens.css` using the WCAG sRGB relative
luminance formula. Displayed ratios are rounded to two decimal places; pass/fail
uses the unrounded value. These are semantic pair checks, not a full screenshot
audit of every rendered pixel, native popup or anti-aliased glyph.

| Foreground | Background | Ratio | Checked minimum | Result |
| --- | --- | --- | --- | --- |
| Text `#242033` | Surface `#FFFFFF` | 15.80:1 | 4.5:1 | Pass |
| Text `#242033` | Canvas `#F5F3F8` | 14.34:1 | 4.5:1 | Pass |
| Secondary text `#625C70` | Surface `#FFFFFF` | 6.39:1 | 4.5:1 | Pass |
| Secondary text `#625C70` | Canvas `#F5F3F8` | 5.80:1 | 4.5:1 | Pass |
| Secondary text `#625C70` | Muted `#F0EEF4` | 5.55:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Primary `#30264F` | 13.85:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Primary hover `#211B3A` | 16.37:1 | 4.5:1 | Pass |
| Secondary foreground `#30264F` | Secondary `#EEEAF5` | 11.69:1 | 4.5:1 | Pass |
| Accent foreground `#A50049` | Accent `#FBEAF1` | 6.73:1 | 4.5:1 | Pass |
| Brand accent `#BA0053` | Surface `#FFFFFF` | 6.54:1 | 4.5:1 | Pass |
| Brand accent `#BA0053` | Canvas `#F5F3F8` | 5.93:1 | 4.5:1 | Pass |
| Success `#176346` | Success subtle `#EAF5EF` | 6.46:1 | 4.5:1 | Pass |
| Warning `#805300` | Warning subtle `#FFF4D8` | 6.08:1 | 4.5:1 | Pass |
| Error `#B42335` | Error subtle `#FDEEF0` | 5.77:1 | 4.5:1 | Pass |
| Information `#245E99` | Information subtle `#EDF3FC` | 6.00:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Success `#176346` | 7.22:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Warning `#805300` | 6.66:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Error `#B42335` | 6.50:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Information `#245E99` | 6.70:1 | 4.5:1 | Pass |
| Sidebar text `#E6E1F1` | Sidebar `#211B48` | 12.48:1 | 4.5:1 | Pass |
| Sidebar secondary `#BDB4D3` | Sidebar `#211B48` | 8.09:1 | 4.5:1 | Pass |
| White `#FFFFFF` | Sidebar selection `#3E355E` | 11.20:1 | 4.5:1 | Pass |
| Control border `#8A8299` | Surface `#FFFFFF` | 3.66:1 | 3:1 | Pass |
| Focus `#BA0053` | Surface `#FFFFFF` | 6.54:1 | 3:1 | Pass |
| Focus `#BA0053` | Canvas `#F5F3F8` | 5.93:1 | 3:1 | Pass |
| Sidebar focus `#FFFFFF` | Sidebar `#211B48` | 15.97:1 | 3:1 | Pass |
| Disabled text `#686170` | Disabled `#EAE7EE` | 4.86:1 | 4.5:1 | Pass |

Disabled control contrast is an additional product check, not a statement that
WCAG requires inactive controls to meet the normal-text contrast threshold.

## Browser and behavior checks performed

Run `node design/khaliduo-system/verify.mjs` from the repo root. Detailed results
are retained in [verification.json](verification.json).

- Nine screens at 1440, 1024, 768, 390 and 320px: 45 combinations with no detected
  document/element horizontal overflow, no checked body/control text under 14px
  and no checked button/link/select/text input/summary target below 44px.
- Searchable specialization: text filtering, keyboard selection, Escape/trigger
  focus restoration and unchanged neighboring field geometry in document space.
- Department eligibility: Engineering offers software tracks; Academic Quality
  does not; changing the department clears the prior specialization.
- Dirty navigation: Keep editing preserves values; Discard exits; validation
  focuses a missing required control; saving confirms the local preview result.
- Library: search, successful no-match state, clear filters and status filtering.
- Employee tabs: arrow-key selection and matching panel content.
- Assessment entry: acknowledgment gates the sample; finish confirms no real
  submission; resume preserves the selected title, due date and assigned version.
- Error retry reaches a successful, separately worded state.
- Modal: initial least-destructive focus, Tab cycling, Escape and opener restoration.
- Embedded 390px layout and expandable mobile navigation.
- Reduced-motion preference removes transitions.
- No JavaScript runtime errors and no HTTP requests from the prototype during review.

Checkbox/radio input squares are 20px inside labeled targets of at least 44/48px;
their expanded hit regions should also be checked on actual touch devices.
Font and logo files load locally. The package contains no assessment answer keys.

The initial narrow-header overflow and a modal reverse-Tab focus issue were
found and corrected before the passing run. A dropdown test initially compared
viewport coordinates across browser auto-scroll; it now compares document
coordinates to distinguish scrolling from actual layout movement.

## Checks still required

1. NVDA/JAWS on Windows and VoiceOver on macOS/iOS: headings, labels, announcements,
   native selects, searchable options, tab panels, transformed mobile table and errors.
2. Actual browser zoom at 200% and 400%, text-spacing overrides and enlarged system
   fonts. The 320px viewport test alone does not establish zoom conformance.
3. Windows high contrast/forced-colors, browser color overrides and real keyboard
   focus visibility at every position, including long dropdowns and notifications.
4. Touch operation, landscape orientation, virtual keyboard overlap and iOS Safari.
5. Arabic/English mixed-content announcements, text expansion, approved RTL item
   content and unchanged visual/audio stimulus presentation.
6. Automated accessibility audit plus manual WCAG 2.2 review of all final states.
7. Real React/Radix integration, actual permission denials, asynchronous failures,
   conflict recovery, late responses, persistence and timed assessment policies.
8. Usability sessions with representative employees/managers, including people
   over 40 and people who experience attention difficulties.

These remaining checks are explicit limits, not passed tests. Application
architecture/unit/E2E suites were not run for this design-only package; no product
source or runtime behavior was changed.
