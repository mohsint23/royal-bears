# Royal Bears / Soundbard Dominion

Discord bot + server manager for a university League of Legends team. Originally "Royal Bears" (RYB), renamed to "Soundbard Dominion" (SBD) in Nov 2026. The bot handles tryout applications, rank tracking, roster management, and self-assignable roles.

## Quick start

```bash
npm install
npm run dev          # bot with file-watch restart
npm run bot          # bot without watch
npm run setup        # apply server blueprint (roles, channels, permissions)
npm run typecheck    # tsc --noEmit
npm test             # node --test src/**/*.test.ts
```

Node >= 22 required. TypeScript via tsx (no build step).

## Stack

- **Runtime**: Node.js + tsx (TypeScript executed directly)
- **Bot framework**: discord.js v14
- **Database**: better-sqlite3 (file at `DATABASE_PATH`, default `./data/royal-bears.db`)
- **Spreadsheet export**: ExcelJS (on-demand `/applicants` command)
- **Google Sheets mirror**: Apps Script web app (`google/applicants-sheet.gs`) — bot POSTs the full table, script redraws the sheet
- **Hosting**: Railway (auto-deploy from main, volume at `/data` for the SQLite file)
- **Repo**: https://github.com/mohsint23/royal-bears (private)

## Environment variables

See `.env.example`. Key ones:
- `DISCORD_TOKEN` — bot token from Discord Developer Portal
- `GUILD_ID` — the Discord server ID
- `RIOT_PLATFORM` / `RIOT_REGION` / `OPGG_REGION` — Riot API regions (euw1/europe/euw)
- `DATABASE_PATH` — SQLite file path (Railway: `/data/royal-bears.db`)
- `GOOGLE_SHEET_WEBHOOK` — Apps Script web app URL (ends in `/exec`)
- `GOOGLE_SHEET_SECRET` — shared secret between bot and Apps Script
- `GOOGLE_SHEET_URL` — the sheet's share link (shown as a button in Discord)
- `TRYOUTS_SINCE` — date cutoff for which tryout tickets appear (e.g. `2026-11-24`)
- `PORT` / `PUBLIC_URL` — web server for tier-list images and `/sheet-edit` (Railway sets `PORT` and `RAILWAY_PUBLIC_DOMAIN`)
- `STAT_CHANNEL` / `ATTENDANCE_CHANNEL` / `PLAYER_DB_CHANNEL` — channel names, with sensible defaults
- `RIOT_API_KEY` — optional fallback; `/setkey` normally supplies the key
- `SEED_DATA` — optional base64 JSON of account links to import when moving host

Riot API keys expire every 24 hours. `/setkey` in Discord replaces it without restarting.

## Architecture

```
src/
  bot/
    index.ts          Entry point: client setup, event wiring, command registration
    config.ts         Env vars, role name maps, tier/division constants
    db.ts             SQLite schema + all queries (accounts, ranks, matches, tickets)
    riot.ts           Riot API client with rate limiting and key expiry
    ddragon.ts        Champion names/portraits from Riot CDN
    format.ts         Embed styling, rank maths, op.gg links
    sync.ts           Pulls rank + games into DB, posts changes to #stat-updates
    util.ts           Roster lookups, staff checks, Riot ID parsing
    web.ts            Express web server (tier list image serving, /sheet-edit endpoint)
    ticketFlow.ts     Tryout questionnaire (pure functions, no Discord dependency)
    tickets.ts        Tryout ticket Discord logic (channel creation, questions, status buttons)
    applicants.ts     Excel export builder (ExcelJS)
    sheet.ts          Google Sheets mirror (POST table to Apps Script)
    tryouts.ts        #tryout-info post + button handler
    ladder.ts         Rank ladder logic
    rank.ts           Rank scoring (tier × 1000 + div × 100 + LP)
    decay.ts          /decay command (shows days since last ranked game)
    roles.ts          Self-assign role buttons (#get-roles: lanes, games, inhouses)
    colours.ts        Colour picker (20 reaction-based colour roles in #colours)
    games.ts          Game role definitions (League, Valorant, Deadlock, DBD, Minecraft, etc.)
    champs.ts         Champion pool image storage
    commands/         One file per slash command (16 commands, registered in index.ts)
      help.ts, register.ts, accounts.ts, profile.ts, team.ts,
      leaderboard.ts, multi.ts, pool.ts, scrim.ts, refresh.ts,
      setkey.ts, applicants.ts, letin.ts, decay.ts, pace.ts, champ.ts
      (+ types.ts for the Command type, index.ts for the list)
    jobs/             Background jobs: poll.ts (30-min rank sync), weekly.ts (Sunday
                      roundup), attendance.ts (daily games check), decay.ts (daily
                      decay warnings), announce.ts (shared channel/ping helpers)
    playerDatabase.ts #player-database board (applicant cards + spreadsheet)
    seed.ts           One-time import of account links from SEED_DATA
  structure.ts        Server blueprint: every role, channel, category, permission overwrite
  setup.ts            Applies structure.ts to the live server (additive, never deletes)
  postHelp.ts         Posts/updates pinned help in #bot-commands
  postRoles.ts        Posts self-assign role buttons in #get-roles
  postWelcome.ts      Posts welcome message
  postTryouts.ts      Posts tryout button in #tryout-info
  postColours.ts      Posts colour picker in #colours
  addTeamC.ts         One-off: added C Team category to existing server
  runAttendance.ts    Attendance check script
  exportApplicants.ts Local Excel export of tryout applicants
  migrateCommunity.ts One-off migration script
  tidyTracker.ts      Database cleanup script
google/
  applicants-sheet.gs Apps Script for the Google Sheet mirror
data/
  royal-bears.db      SQLite database (gitignored)
  pool-images/        Uploaded tier list images
  tier-lists/         Tier list images from tryouts
assets/
  server-banner.svg/png, server-icon.svg/png, avatar.svg/png, banner-*.svg/png
```

## Key features

### Tryout ticket system
- Player presses "Open a tryout ticket" button in #tryout-info
- Bot creates private `#tryout-<name>` channel (visible to applicant + staff)
- Asks questions one at a time: Riot ID, year, team preference (A/B/C), peak rank, current rank, main role, secondary roles, tier list image, availability
- Posts summary card with Trialling/Accept/Decline/Close buttons
- Accept/Decline DMs the applicant; Close deletes channel
- All answers stored in SQLite, never lost
- Auto-syncs to Google Sheet on every ticket change

### Rank tracking
- Players link Riot accounts via `/register riot-id:Name#TAG` (up to 5 accounts)
- Bot polls Riot API every 30 minutes for rank changes
- Posts tier/division changes to #stat-updates (ignores LP-only moves)
- Rank roles auto-assigned from best linked account
- Sunday 18:00 UK: weekly roundup (most games, best winrate, team champs, standings)

### Roster games check
- Every morning: #attendance report of each roster's ranked games against `WEEKLY_GAME_TARGET` (10/week, all linked accounts). Monday reports the finished week and is the only day that pings
- Every morning: Diamond+ decay warnings in #stat-updates for anyone running low
- `/pace` and `/decay` give the same reports on demand; `/champ` sets per-player champion targets that the report tracks

### Server structure
- Defined in `src/structure.ts` — single source of truth
- `npm run setup` applies it additively (never deletes)
- Teams: A Team, B Team, C Team — each with own category, channels, voice
- Two audiences: Community (everyone) and Member (uni students, via `/letin`)
- Role hierarchy: colour picks > team colours > rank colours

### Self-assign roles
- #get-roles: lane buttons (Top/Jg/Mid/ADC/Sup), game buttons, Inhouses toggle
- #colours: 20 reaction-based colour roles
- Game roles: League, Valorant, Deadlock, Dead by Daylight, Overwatch, Among Us, Minecraft — all pingable

### Google Sheet integration
- Bot POSTs full applicant table to Apps Script web app on every change
- Sheet edits (status, notes, IGN, ranks) POST back to bot's `/sheet-edit` endpoint
- Two-way sync: Discord ticket <-> Google Sheet row
- Tier list images served via bot's web server with unguessable tokens

## Deployment

Railway auto-deploys from `main`. Volume mounted at `/data` for SQLite persistence.

**Important**: commit on a branch and open a PR — never push straight to main. Never merge PRs without being asked.

## Testing

```bash
npm test                    # all tests
npm run typecheck           # type checking only
```

Tests use Node's built-in test runner. Key test files:
- `src/bot/ticketFlow.test.ts` — questionnaire logic
- `src/bot/ladder.test.ts` — rank ladder ordering
- `src/bot/rank.test.ts` — rank scoring
- `src/bot/decay.test.ts` — decay calculations

## npm scripts reference

| Script | Purpose |
|---|---|
| `npm run dev` | Bot with file-watch restart |
| `npm run bot` / `npm start` | Run the bot |
| `npm run setup` | Apply server blueprint |
| `npm run post-help` | Post/update pinned help |
| `npm run post-roles` | Post self-assign buttons |
| `npm run post-welcome` | Post welcome message |
| `npm run post-tryouts` | Post tryout button |
| `npm run post-colours` | Post colour picker |
| `npm run export-applicants` | Local Excel export |
| `npm run attendance` | Run attendance check |
| `npm run preview` | Preview embeds at localhost:7333 |
