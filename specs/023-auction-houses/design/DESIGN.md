# Auction houses: visual direction

Status: approved, including design round 2 (27 Dec 2026). The helper screens (sharing work, answering an offered
share) were added at the start of M3 and approved the same day, with exact points and a bar that never covers
a row. The bulk and split screens were added at the start of M4 (27 Dec 2026) and approved the same day with two additions (dates beside bids, the parts' total). The routine screens were added
at the start of M5 and approved on 28 Dec 2026. The owner added four rules for the build (compact headers on
working screens, wide board columns, no repeated crest on one house's board, confetti once) and, on 28 Dec 2026,
one more: no side panels. The prototype and the product both follow all five. The managers field, the Accounts tab
and "Manage houses" from the employee portal were added on 28 Dec 2026 at the owner's request.

Open `prototype/index.html` in a browser. It is one file with no server, network
or real data. The dark bar at the top switches surface, screen, palette, light
or dark, and English or Arabic. The address keeps the current view, so a link
opens the same screen.

## The idea

The Khaliduo logo is a shield, so each auction house is a real house with arms.

- **Crest.** Each team has one colour and one simple shape. A house's crest is
  made from the teams in it: one team fills the shield, two share it half and
  half, three or four divide it, and five or more carry the company horse. The
  AI + Design house shows both teams. Nobody draws or uploads a crest.
- **Banner.** The house list, the leaderboard and statistics open under a great
  banner: the hero. It hangs from the top edge with a pointed hem, gold trim and
  the company horse on both sides. House cards and auction cards are smaller banners in the house's own colours.
- **Sealed envelope.** One closed envelope per bidder. It shows how many people
  compete and nothing else, which is exactly what the sealed-bid rule allows.
- **Figures.** Points and countdowns use heavy, condensed Roboto. The font is
  already in the product; only its width changes.

## Rules for every later milestone

| Topic | Rule |
|---|---|
| Colour | Components use only `--ah-*` tokens. The portal and desktop map them to the employee's palette (Orbit, Ember, Forest); the dashboard maps its own colours. |
| Team colours | They identify a team and never mean good or bad. The shape always comes with the colour. |
| Status | Green, amber and red always carry a word. |
| Gold | Only for first place, time running out, the current choice in a hero, and the trim. Never for an ordinary button or a warning. |
| Column meaning | Each of the six meanings has one colour and one icon, on the board, in the house summary bar and in settings. The column name is always beside it. |
| Type | Roboto for English, Tajawal for Arabic, Western digits in both. Sentence case; no capital-letter labels. |
| Layout | Titles, headers, cards, the podium and key numbers are centred in a column of at most 1120 px (the board 1500 px). Inside a form, a paragraph, a message or a table, text starts from the reading side. |
| Hero | Only the house list, the leaderboard and statistics use the full `Hero`: a drawing or crest, the title, one sentence, then the key numbers or the main choice. |
| Working header | Every working screen (house board, open auctions, bid form, review queue, ticket thread, my work, publish, settings) uses `Bar`: one line with the crest or icon, the title, one short fact and the actions, on the same cloth and gold trim. It is at most 64 px high on a wide window and wraps on a phone. Content starts directly under it. In the employee app the views stand in the same line. A page with a way back keeps its whole title instead, and leaves the views to the page it came from. Where the row of views is wider than a phone it scrolls by itself, keeps the open view in sight and fades at the side where it goes on. |
| First view | In the desktop app at 980 px wide, at least the first full row of cards is visible without scrolling, at the window's minimum height of 640 px. |
| Pop-ups | Nothing slides in from the side of the screen, on the dashboard, the portal or the tracker. Details open in `Popup`: centred, 760 px wide at most (560 px for lists such as notices), page dimmed behind it, a small house banner with a gold hem and the X in the corner, and its own scrolling under that banner. The X, Escape and a click outside close it. Keyboard focus stays inside and returns to what opened it. It mirrors in Arabic and fills the screen on a phone. A click that began inside, such as selecting text, does not close it. |
| Full pages | Large flows are pages, never pop-ups: publish a task, compare bids, award a quantity, award parts, one routine task, settings. |
| Choosing managers | Managers are employees, never dashboard accounts. The leaders of the ticked teams come first as one-tap cards, each marked "Team leader" with the team's small crest and name; a labelled search over all employees stands under them. A leader is a suggestion, never chosen for the admin and never required. Creating and editing a house use the same field. At least one manager, several allowed. |
| Finding a person | Results open under the field and show initials, name, job title and team. Arrows move, Enter chooses, Escape clears. A person who cannot be chosen stays in the list with the reason in words. The search ignores hamza, ta marbuta and final ya differences. |
| Manage houses frame | A house manager without a dashboard account opens the manager screens from the employee portal: a top bar with the mark, "Manage houses", the person's name and "Back to my portal", then one row of views. No side menu. It keeps the employee's own palette. Team crests, Houses and Accounts are not in it. |
| Board columns | A column is never narrower than 264 px. When they do not all fit, the board scrolls sideways inside its own box and the page does not. Column headings stay in view. An empty column has the same width. |
| Crest on cards | On one house's board, cards carry no crest and no colour stripe, because every card has the same one. Where houses are mixed (My work, open auctions, review queue), each card shows both. |
| Depth | Three layers: a lit page background, raised cards with a light top edge, and dark clock plates. No flat pale page. No blur or glass. |
| Live | Only something live glows: a clock with less than six hours left, and more strongly in the last hour. Nothing else glows except first place and one key number in a hero. |
| Points | Always the exact figure that will be posted, with up to two decimals: 30% of 55 is 16.5, never 17. A share is cut to the cent and every leftover cent stays with the winner. |
| Bottom bar | A bar that stays at the bottom never covers content. In a window shorter than 760 px it moves above the list or the work it belongs to and scrolls with the page. |
| Shares | A task's points hang from one gold rail as pennons, one per person, each as wide as its share. An accepted share hangs full length under the wax seal; an unanswered one is short and pale; a declined one is struck through. The person who won the task always holds the remainder, so shares can never add up wrong. The state is also written in words beside every name. |
| Quantity | A bulk task is one roll of cloth between two gold finials, with a tape under it. Each accepted bid is a length dyed in that person's colour, as long as its share; bare cloth is what nobody has taken; gold lengths are lots about to go back in auction. The figures are always written on it. |
| Parts | A split task is one cloth cut into panels, one per part. A panel is dyed in the colour of the person who takes it. When one person takes everything, the gaps close. |
| Versions | The versions of a routine task hang in order from one gold seam, one pennant each. The length is the chosen measure, always from zero, with the figure under it and the average as a dashed, labelled line. An unfinished version is a short pennant in the colour of its column meaning and is not measured. The empty place at the end publishes the next version. |
| Points each | Always two decimals (0.15). Quantity times points each is exact to the cent and is never rounded. |
| Units | The name of a unit is typed the way it follows a number (300 photos, 300 صورة), so sentences say "points each" and never need another form of the word. |
| Main action | In the tracker at 980 by 640 px the main action of a screen (send, accept, decline) is visible without scrolling: directly under what it answers, or in a footer that stays in view. |
| Screen sizes | Screens respond to their own container, so one employee screen fits the portal, the tracker window (980 px minimum) and a phone. |
| Right-to-left | Logical CSS properties only. Time in charts runs right to left in Arabic. |
| Motion | Hover and press on every control; key numbers count up once; clocks tick; the envelope seals; the podium rises with one burst of confetti that plays once when the screen opens and then stops, and does not replay when the month or house changes; screens and pop-ups ease in. Only transform and opacity move (a colour or shadow may fade); a width, a height or a gap changes at once, so a slider answers the finger. A daily action takes less than 300 ms. Everything stops under reduced motion and every result is also written in words. |
| Drawings | Twelve drawings in `prototype/src/art.tsx`, one style: violet, gold and magenta, no people. An empty state is a drawing, what it means, and the next step. An empty column is a small drawing and a short line, never the word "Empty". |
| Charts | Averages are marked and labelled. Podium height is proportional to points. Every chart has the numbers beside it. A change shows an arrow, a number and the month it is compared with. |
| Names | Anything a house or admin names has an English and an Arabic version. One is enough; it then shows in both languages. |
| Contrast | Text is at least 4.5:1, large text 3:1, measured on the painted pixels because surfaces are gradients. White button text needs the darker end of the fill. The edge of a field is `--ah-control`, at least 3:1; `--ah-line` is only for dividers. |
| Press area | Every control can be pressed on at least 44 by 44 px. A control that looks smaller (a choice, a name in a table) has an invisible area around it; where such controls wrap or scroll they are 44 px high themselves. |
| Headings | One `h1` in the header, then `h2` for every card, panel and empty state, `h3` inside them. No level is skipped. |
| Long names | A name wraps, to two lines on a card and three on the phone podium, and a heading shows the whole of it in its tooltip. The podium leaves air between the laurel and the name. |
| Wording | A button names its action and the result repeats it: Publish, then Published. An error says what to do next. |

## What each main screen adds

- **House list.** One rich card per house: banner, live clock, open, underway and
  in-review counts, a bar of its work by column meaning, and its managers. The
  hero carries open auctions, auctions closing within six hours and points this
  month.
- **Board.** Cards carry people, progress, open tickets and the deadline, or the
  clock while the auction is open. High priority and blocked show as badges at
  the top of the card. The house's identity is in the bar above the board.
- **Compare bids.** All bids sit on one points scale in the hero. A bidder at
  the open-task limit shows a warning and can still win with a written reason,
  or cannot be chosen if the house sets "block".
- **Publish, three kinds.** Three drawn choices on top: one task, many of the same, in parts. Only the points
  section changes. It adds up what the whole task may cost. A kind the house has turned off is not shown.
- **Bid on a quantity.** The roll shows the bidder's own length while the quantity and the points each change.
  The total and "Review and seal" sit together directly under them. The roll never hints at other bids.
- **Bid on parts.** The panels are the buttons: press one, then set its points. Or one total for the whole
  task. A bid is one or the other, and it stays one bid per person.
- **Award a quantity.** Bids in order of points each. Accepting one measures it off the roll. If fewer are left
  than a bid asks for, the button offers what is left, but only when that bidder agreed. Skipping a cheaper
  bid, or choosing someone at the open-task limit, needs a written reason.
- **A proposed date** sits beside every bid whose deadline was negotiable: the date itself, then how many days later
  (amber) or sooner (green). Bidders on parts give one date per part.
- **Award parts.** Every bid under its part, side by side, and the bids for the whole task beside them. Above
  those stands what the cheapest bid on every part adds up to, with the parts nobody bid on named. An incomplete total is
  greyed, because it cannot be compared yet. One press chooses that set.
  Choosing one way clears the other. The same two reasons apply.
- **What nobody took.** Straight after the award: put it back in auction (a quantity can be cut into smaller
  lots), assign it to someone, or close it. It can be done in steps.
- **Share the work.** The winner sees the pennons change while moving a slider, and picks people from a list of
  the house beside it. Shares not sent yet come first; "You keep whatever you don't share" comes last.
- **A share offered to me.** Who asks, what the helper would do, the pennons, then the points and the answer.
  Accepting unrolls the helper's own pennon and stamps the seal. Declining may carry a reason. My work shows a
  strip while an offer waits.
- **Shares elsewhere.** The task pop-up shows the pennons to the manager, who approves or refuses only when the
  house asks for it. The review queue lists who receives how many points, the bonus included.
- **Routine tasks of a house.** One card per routine: its pennants, the average, how many were on time, and
  "Publish version N". Reached from the board.
- **One routine task.** The pennants, then the chosen version beside the average of all finished ones, what
  changed from the version before, the combined totals, who did it how often, and a table of every version.
- **Publish it again.** The normal publish form, already filled in. A strip on top names the version it was copied
  from and lists only what is different this time, each with "Put back". Beside the points stands what the
  last three versions really cost. An unfinished last version gives a warning, or stops the publishing if the house says so.
- **Make it a routine.** A switch at the end of the publish form, or a button in the pop-up of a task that exists.
  That task becomes version 1 and carries on unchanged.
- **A routine for the employee.** Cards carry "Version N". The bid form shows the bidder's own earlier versions
  and nothing about anyone else's.
- **Archiving a partly given-out task** asks first and says that what is left will be closed and that tasks
  waiting on it will stop waiting.
- **Leaderboard.** A stage with gold, silver and bronze, medals, a crown and a
  wreath for first place. Each row shows the change in place, a six-month trend and
  the change in points.
- **Statistics.** Tiles with the change from last month, then three groups:
  ahead, on track, behind. The groups use the band settings (115% and 85%).
- **Settings.** The levels are crests in a row under the bar. Each section has an
  icon.
- **Managers of a house.** The chosen people stand first, with a quiet line on anyone without a dashboard account:
  "Opens Manage houses from their employee portal". A chosen leader's card stays in place with a tick, so nothing
  jumps. With no team ticked, or no leader set, a sentence says so. For a house open to every team the leaders of
  all teams are in a list that scrolls.
- **Ask to do a task.** A full page from My work. The house comes first as centred cards with crests, then one card
  under the chosen house's cloth: title, description, files, the points large in the middle, and the dates. Everything
  else the house's form shows is closed under "More about the work", which names what is inside and opens by itself
  when one of its fields is required or wrong. A house that takes no request from this person now says why under the
  crests. After sending, the request opens in My requests. The old "Request a task" buttons open this form too.
- **My requests, and Requests for the managers.** A list with one request open beside it, like the reviews. What a
  manager changed stands on a warm ground, centred: the old value struck out, an arrow that follows the reading direction, the new
  one in bold. Points are the largest, and are not repeated under it. Long texts stand under each other. A link opens
  the list its request is in. Only the count of what waits for the reader is red.
- **Answering a request.** "Agree as asked" is one press. "Change something" opens the full form in the same place,
  and its button says whether the work starts at once or goes back first.
- **Requested.** Cards and tasks that came from a request carry this mark.
- **Accounts.** Accounts not linked to an employee come first, each with its role and houses. Linking and unlinking
  open inside the row. The employee with the same email is suggested first; the button names the person. Unlinking
  says what stops until the account is linked again: bidding and taking on work in the houses it can manage.

## Screens

| Screen | Dashboard | Portal | Desktop |
|---|---|---|---|
| House list | yes | | |
| House board | yes | own work | own work |
| Publish a task, with "this task only" or "house default" | yes | | |
| Open auctions and bid form | | yes | yes |
| Compare bids and award | yes | | |
| Bid on a quantity, on parts or on the whole task | | yes | yes |
| Award a quantity, award parts, deal with the rest | yes | | |
| Share the work, answer an offered share | sees it in the task | yes | yes |
| Routine tasks, one routine, publish it again | yes | | |
| Own earlier versions, in the bid form | | yes | yes |
| Review queue | yes | yes | yes |
| Ticket thread | yes | yes | yes |
| My points | | yes | yes |
| Leaderboard | yes | yes | yes |
| Statistics | everyone | own only | own only |
| Settings: rules | yes | | |
| Settings: team crests, houses, accounts | admins | | |
| Ask to do a task, My requests | | yes | yes |
| Requests: answer, change, decline | yes | in Manage houses | |
| Manage houses: the manager's dashboard screens in the slim frame | | house managers without a dashboard account | |
| Components | yes | yes | yes |

State is shared inside one visit: seal a bid in the desktop app and the
dashboard board shows one more envelope; mark a ticket fixed as the employee and
the manager can close it.

## Notes for M1

- `frontend/shared/typography.css` forces Tajawal on all Arabic text with
  `!important`. The condensed figures need one agreed exception there.
- Lucide icons are in the dashboard only; the desktop uses Remix Icon. Shared
  employee screens need one icon source in both.
- Some existing light palettes give small text just under 4.5:1 contrast. The
  feature tokens correct this without changing the shared palettes.
- Board columns are data. Each has a name chosen by the house and one of six
  meanings: open for bids, given, being worked on, handed in, with an acceptor,
  accepted. Drag rules read the meaning, never the name. Only the person doing
  the work drags a card, and only between "given" and "being worked on" columns.
  "Start work" in the task does the same by touch or keyboard, and so does
  picking "Working on this now". Every meaning keeps at least one column, so no
  task can be left without a place.

## Settings

- `prototype/src/catalogue.ts` lists every rule once: key, type, default, and
  which levels may set it (company, house, task). The screen is generated from
  the list, so a new rule needs one entry and no new screen. M1 moves the list to
  the server, which validates and resolves it.
- A house or task stores only what differs. Every row says where its value comes
  from and can return to it. The company view shows which houses differ.
- Changes are saved together and recorded: who, where, before, after, when.
- Admins set the company, any house, team crests, the houses themselves and which employee an account belongs to.
  House managers see only the houses they manage.
- Team crests: 8 colours and 10 shapes in `prototype/src/arms.ts`. Existing and
  new teams get a default pair in order of creation; no two teams share a pair.
  The first five colours were tested together for colour blindness. Beyond
  those, the shape is what tells teams apart.

## One column in full

- A column draws its first cards (10, a house rule) and then one full-width button in the column's own colour:
  **See more (N more)**. The number in the header is always the whole column.
- The page is a working screen: the one-line header with crest, "All work in ..." and "Back to board". It uses the whole
  width. One panel holds search, the switch between cards and list, the filters and the count; it fits one row of
  filters at 980 px, so the first row of cards is in sight.
- A filter in use has the accent colour around it. The count reads "15 of 150 tasks" and is spoken when it changes.
- List: the headings are the buttons that sort. The arrow's place is kept, so nothing moves. Late dates and high
  priorities are in the warning colour and in words. Narrow windows scroll the table, never the page.
- New rows come in where the scroll ends, with a button for the keyboard. Nothing on screen jumps.
- Tasks open in the same centred pop-up. No side panel.
- In the tracker, **Manage houses** stands above the header beside the language, because it leads out of the person's
  own work.

## Rebuild

Run `npm ci --prefix frontend/admin-dashboard` first, then from this folder:

```
node prototype/build.mjs
node ../../../frontend/admin-dashboard/node_modules/typescript/bin/tsc -p prototype/tsconfig.json
```

## Strikes, bans and work that comes back (M6)

- **The seal.** The right to bid is a wax seal. Each strike cracks it; at the limit it breaks in two. The number is always written beside it, so the drawing
  is never the only sign. The wax red is used nowhere else.
- **A strike shows its effect before it is given:** the form draws the seal as it will be afterwards and says so in words. Nobody is banned by surprise.
- **Taking work back says what is lost and what is kept** (no points, the work returns, tracked time stays, no strike) before it asks why.
- **Work that came back** is a card with "Came back to you". Its pop-up shows who had it, who bid before with their price, and the ways on.
- **An employee without strikes sees nothing about strikes.** With some, a calm card on "My points". When banned, the card replaces the bid form.

## Points, leaderboard and statistics (M7)

- The stage, the standings, the bars from the average line and the dial are the approved round 2 screens. Each person's line names one of the four bands (far above, above, on, below average); the three groups only
  gather them.
- People without points in the period are shown last under "Behind", with a dash instead of a face-sized zero, so the manager sees who has not taken part.
- With fewer than three people the stage has only the places that exist. With nobody it is an empty stage with one line that says what fills it.
- Where an average would give away one other person's points, the dial and the line are left out and a sentence says why.
- When some houses keep their leaderboard private, the company board says so under the ranking.
