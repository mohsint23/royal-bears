import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_RACE_START, parseRaceDate, RACE_END, racePhase, raceStandings, type Racer } from './raceRules.js'

const START = DEFAULT_RACE_START
const after = START + 1000

const racer = (name: string, rank?: Partial<Racer['rank']> & { tier: string | null }, joinedAt = 0): Racer => ({
  discordId: name,
  name,
  riotId: `${name}#EUW`,
  joinedAt,
  rank: rank
    ? { division: 'IV', lp: 0, wins: 0, losses: 0, updated_at: after, ...rank }
    : undefined,
})

test('the race ends at UK midnight going into 1 February 2027', () => {
  assert.equal(new Date(RACE_END).toISOString(), '2027-02-01T00:00:00.000Z')
})

test('phases run signup, live, over', () => {
  assert.equal(racePhase(START - 1, START), 'signup')
  assert.equal(racePhase(START, START), 'live')
  assert.equal(racePhase(RACE_END - 1, START), 'live')
  assert.equal(racePhase(RACE_END, START), 'over')
})

test('higher rank wins, LP counts in full above Master', () => {
  const { placed } = raceStandings(
    [
      racer('diamond', { tier: 'DIAMOND', division: 'I', lp: 99 }),
      racer('master', { tier: 'MASTER', division: 'I', lp: 10 }),
      racer('gm', { tier: 'MASTER', division: 'I', lp: 400 }),
    ],
    START,
  )
  assert.deepEqual(placed.map((r) => r.name), ['gm', 'master', 'diamond'])
})

test('a tie goes to fewer games, then to whoever entered first', () => {
  const { placed } = raceStandings(
    [
      racer('grinder', { tier: 'EMERALD', division: 'II', lp: 50, wins: 40, losses: 30 }, 1),
      racer('efficient', { tier: 'EMERALD', division: 'II', lp: 50, wins: 20, losses: 10 }, 3),
      racer('early', { tier: 'EMERALD', division: 'II', lp: 50, wins: 40, losses: 30 }, 0),
    ],
    START,
  )
  assert.deepEqual(placed.map((r) => r.name), ['efficient', 'early', 'grinder'])
})

test('last season ranks and unranked entrants are not placed', () => {
  const { placed, unplaced } = raceStandings(
    [
      racer('stale', { tier: 'CHALLENGER', updated_at: START - 1 }),
      racer('unranked', { tier: null }),
      racer('none'),
      racer('iron', { tier: 'IRON' }),
    ],
    START,
  )
  assert.deepEqual(placed.map((r) => r.name), ['iron'])
  assert.deepEqual(unplaced.map((r) => r.name).sort(), ['none', 'stale', 'unranked'])
})

test('race dates parse as UK midnight and reject nonsense', () => {
  assert.equal(parseRaceDate('2027-01-08'), Date.UTC(2027, 0, 8))
  assert.equal(parseRaceDate('2027-02-31'), undefined)
  assert.equal(parseRaceDate('8 Jan'), undefined)
})
