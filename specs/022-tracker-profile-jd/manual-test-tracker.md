# Manual test: Khaliduo tracker 2.0.24 (spec 022)

For the owner. Use a test employee and, for steps 14 to 17, the disposable VM
from `e2e/README.md` or a spare computer. The backend with the spec 022 routes
must be deployed to the environment the installer points at.

## Build and install

1. On your machine, from `frontend/desktop-agent`, build the installer the
   usual way (see the desktop release steps). Confirm the file name and that
   the version in the window title / Settings shows **2.0.24**.
2. Install it on the test computer over the existing Khaliduo. Sign in as the
   test employee if asked. Check the tracker starts and the timer runs as
   before.

## Profile

3. Open the **Profile** tab. Check: photo or initials, name, job title,
   employee code, email; Work (teams, leaders, join date, service, status,
   time zone, schedule, leave); Professional; This computer (name and
   version 2.0.24).
4. Type a short "About me", press **Save**, see "Saved.". Reload the tab
   (switch away and back) and check the text is still there. Try more than
   1,000 characters: the box stops at 1,000.
5. Under **Request a correction**, choose "Job title", write a value, press
   **Send to HR**. Check it appears under "Your corrections" as Open and in
   the HR queue on the web.

## Job description

6. On the web, send the test employee a job description (version 1).
   Within 5 minutes (or when the tracker window gets focus) a dot appears on
   the **Profile** tab and a banner "HR sent you a job description…" appears
   above the page. The tracker keeps tracking.
7. Open Profile, read the job description. Each section's duties are
   numbered 1, 2, 3… (restarting per section), on screen and in the PDF.
   Press **Approve**; one
   confirmation says "You are approving this job description". Confirm.
   Check "Approved on <date>", the dot and banner disappear, and the web shows
   it approved via the tracker with this device and version.
8. Press **Save PDF**, choose a folder, open the PDF.
9. Press **Request an edit**, try a 5-character comment (refused: "Write at
   least 10 characters."), then a proper comment. Check HR sees it.
10. On the web, edit and send version 2 with "What changed". On the tracker,
    check "What changed" shows, and that **Highlight changes since the
    version you saw** marks added items (green underline) and removed items
    (struck through). Press **Request changes** with a section and comment;
    check the version shows "changes requested" on the web.

## Assessments

11. Open **Assessments**. Check exams are listed with time allowed and the
    availability window; states read Ready / Waiting for HR / Scheduled /
    Window closed / In progress / Done. The tab badge counts ready and due
    items.
12. **Ask for an exam**: pick an available exam, add a note, **Send
    request**. It appears under Exam requests as "Waiting for your team
    leader". Cancel it; it shows Cancelled.
13. If a questionnaire, staff survey or check-in is due, press **Open**: the
    employee portal opens in the browser (screenshots pause as before for the
    survey and check-in).

## Exam without a code

14. Assign and approve an exam with no availability limit. On the tracker
    press **Start exam**. A separate "Khaliduo exam" window opens on the exam
    page and goes straight to the exam list without asking for a code.
    Check: no menu, right-click does nothing, Ctrl+P / F12 / Ctrl+Shift+I do
    nothing; F5 reloads and the exam continues.
15. Copy is not possible from an address bar (there is none). Optional: try
    to open the same ticket link in a browser; it must be refused ("This exam
    link can only be opened from the Khaliduo tracker.").
16. Press the window's close button during the exam: a confirmation asks
    "Close the exam window?". Choose **Stay in the exam**: nothing happens.
    Close again and choose **Close the window**: the window closes and the
    exam records an exit (spec 021). Press **Start exam** / **Continue exam**
    again to go back.

## Idle hold during an exam

17. Start an exam (tracker window or the browser with a code). Leave mouse
    and keyboard alone longer than the idle threshold (15 minutes). The idle
    alert must **not** pop up over the exam. On the web, check idle time was
    still recorded for that period. Submit the exam (or let the deadline pass
    plus 5 minutes): if you are still idle, the alert now appears as usual.
    On the web, the exit list shows any exit caused by a tracker window as
    "Tracker window" and does not count it.

## Exam device with several computers

18a. Give the test employee a second active computer (sign in on another
     test machine). On the web, Employees list and Devices page show
     "Several devices, none chosen"; the filter lists him. On either
     computer the tracker's Assessments page says **Ask HR to confirm your
     exam device**, and Start exam does not open an exam without a code.
     An HR code still works at `/exam`.
18b. On the Devices page, as HR, press **Mark as exam device** on the first
     computer and confirm. It shows **Exam device**; he leaves the filter.
     On that computer Start exam opens without a code; on the other the
     tracker says exams without a code open on his exam device. Mark the
     second computer: the mark moves (check the audit log).
18c. Revoke the marked computer. With one active computer left, that one
     is the exam device again; with two or more left, "Ask HR to confirm
     your exam device" returns.

## More than one screen (tracker after 2.0.24)

On a computer with two real screens, better with different scaling:

- M1. Open the exam window: the other screen is fully covered, with its message.
- M2. Start the exam and click the covered screen: no "You left the exam page"
  dialog appears and the answers still take the keyboard.
- M3. Move the exam to the other screen (Win+Shift+arrow, also in full screen):
  the cover changes places and never sits over the exam.
- M4. Unplug the second screen and plug it in again: the exam stays visible and
  the screen is covered again.
- M5. Close the exam window: both screens are back.

## Refusal on an old or other device

18. On a computer that is not the employee's exam device (or with HR's
    "Allow exams without a code" switched off), press **Start exam**. A plain
    message explains why, with "Ask HR for a code and use the exam link." and
    **Open the exam link**, which opens `/exam` in the browser.
19. With an older tracker (2.0.23), the exam is not startable from the
    tracker at all; HR's editor note shows the employee below 2.0.24.

## Arabic

20. On Assessments or Profile, switch to **العربية**. Both tabs read right to
    left in Arabic, including the confirmation dialogs and the exam window's
    close confirmation (when started in Arabic). Switch back to English. The
    rest of the app (Tracker, Tasks, Requests, Settings) stays English.

Record the installed version from the device itself (Profile, "Khaliduo
version"), not from the download page.
