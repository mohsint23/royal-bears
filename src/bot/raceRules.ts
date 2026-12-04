/**
 * The rules of the Iron IV race, free of Discord, config and the database so
 * they can be tested on their own (see race.test.ts).
 *
 * Ranked Rush (Season 1 2027) puts every visible rank back to Iron IV while
 * keeping MMR. The race is simply: whoever has the highest Solo/Duo rank on the
 * account they entered with when January ends, wins.
 */

import { rankScore } from './rank.js'

/** 31 January 2027, 23:59:59 UK. London is on GMT in winter, so UTC midnight of 1 Feb. */
export const RACE_END = Date.UTC(2027, 1, 1, 0, 0, 0)

/**
 * Riot has only said "January 2027" for the reset; early January is the usual
 * pattern. Staff correct it with `/race start` once the date is known. It only
 * decides when the live board starts showing ranks — the result is read at the
 * deadline, long after everyone has been reset.
 */
export const DEFAULT_RACE_START = Date.UTC(2027, 0, 7, 0, 0, 0)

export type Phase = 'signup' | 'live' | 'over'

export function racePhase(now: number, start: number, end = RACE_END): Phase {
  if (now >= end) return 'over'
  if (now >= start) return 'live'
  return 'signup'
}

export type RacerRank = {
  tier: string | null
  division: string | null
  lp: number
  wins: number
  losses: number
  updated_at: number
}

export type Racer = {
  discordId: string
  name: string
  riotId: string
  joinedAt: number
  rank?: RacerRank
}

export const gamesPlayed = (r: Racer) => (r.rank ? r.rank.wins + r.rank.losses : 0)

/**
 * Highest rank first. A tie on tier, division and LP goes to whoever got there
 * in fewer games, then to whoever entered first.
 *
 * Only a rank read after the season started counts, so last season's Diamond
 * never sits on top of the board in the days before the reset reaches Riot's API.
 */
export function raceStandings(racers: Racer[], start: number) {
  const counts = (r: Racer) => Boolean(r.rank?.tier) && r.rank!.updated_at >= start

  const placed = racers
    .filter(counts)
    .sort(
      (a, b) =>
        rankScore(b.rank) - rankScore(a.rank) ||
        gamesPlayed(a) - gamesPlayed(b) ||
        a.joinedAt - b.joinedAt,
    )
  const unplaced = racers.filter((r) => !counts(r)).sort((a, b) => a.joinedAt - b.joinedAt)
  return { placed, unplaced }
}

/** "2027-01-08" → that day's 00:00 UK. January is GMT, so this is UTC midnight. */
export function parseRaceDate(text: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  if (!m) return undefined
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const back = new Date(at)
  // Reject 2027-02-31 and friends rather than letting Date roll them over.
  if (back.getUTCMonth() !== Number(m[2]) - 1 || back.getUTCDate() !== Number(m[3])) return undefined
  return at
}
