# Auction houses: visual direction

Status: M0 is approved (27 Dec 2026). The settings screens below were designed at
the start of M1 and wait for the owner's approval. No product code exists yet.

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
- **Banner.** The house list is a hall of hanging banners. This is the boldest
  screen; everything around it stays quiet.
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
| Type | Roboto for English, Tajawal for Arabic, Western digits in both. Sentence case; no capital-letter labels. |
| Layout | Screens respond to their own container, so one employee screen fits the portal, the tracker window (980 px minimum) and a phone. |
| Right-to-left | Logical CSS properties only. Time in charts runs right to left in Arabic. |
| Motion | Four moments: banners unroll, a bid is sealed, the podium rises, a panel or notification arrives. All stop under reduced motion. |
| Charts | Averages are dashed and labelled. Podium height is proportional to points. Every chart has the numbers beside it in a table or list. |
| Wording | A button names its action and the result repeats it: Publish, then Published. An error says what to do next. |

## Screens

| Screen | Dashboard | Portal | Desktop |
|---|---|---|---|
| House list | yes | | |
| House board | yes | own work | own work |
| Publish a task, with "this task only" or "house default" | yes | | |
| Open auctions and bid form | | yes | yes |
| Compare bids and award | yes | | |
| Review queue | yes | yes | yes |
| Ticket thread | yes | yes | yes |
| My points | | yes | yes |
| Leaderboard | yes | yes | yes |
| Statistics | everyone | own only | own only |
| Settings: rules | yes | | |
| Settings: team crests, houses | admins | | |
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
- Admins set the company, any house, team crests and the houses themselves.
  House managers see only the houses they manage.
- Team crests: 8 colours and 10 shapes in `prototype/src/arms.ts`. Existing and
  new teams get a default pair in order of creation; no two teams share a pair.
  The first five colours were tested together for colour blindness. Beyond
  those, the shape is what tells teams apart.

## Rebuild

Run `npm ci --prefix frontend/admin-dashboard` first, then from this folder:

```
node prototype/build.mjs
node ../../../frontend/admin-dashboard/node_modules/typescript/bin/tsc -p prototype/tsconfig.json
```
