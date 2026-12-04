/**
 * The Iron IV race: highest Solo/Duo rank at the end of January 2027 wins.
 *
 * Ranked Rush resets every visible rank to Iron IV at the start of Season 1
 * 2027. The race rides on the rank tracking that already exists — the 30-minute
 * poll keeps ranks current, and this file only reads them back out.
 *
 * In the race channel the bot keeps two messages: the announcement, and a live
 * board with the Join / Leave buttons, edited after every poll. Their ids are
 * stored so editing them never touches anything else in the channel. When the
 * deadline passes the standings are frozen and a results message is posted.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type EmbedBuilder,
  type Guild,
  type TextChannel,
} from 'discord.js'
import { config, QUEUE } from './config.js'
import { accounts, raceEntries, ranks, riotId, settings } from './db.js'
import { syncAccount } from './sync.js'
import { baseEmbed, GOLD, opggLink, rankLabel, tierColour } from './format.js'
import {
  DEFAULT_RACE_START,
  gamesPlayed,
  RACE_END,
  racePhase,
  raceStandings,
  type Racer,
} from './raceRules.js'

const PREFIX = 'race:'
const JOIN = 'race:join'
const LEAVE = 'race:leave'
export const isRaceButton = (customId: string) => customId.startsWith(PREFIX)

const START_KEY = 'race_start'
const BOARD_KEY = 'race_board' // "channelId:announcementId:boardId"
const FINAL_KEY = 'race_final' // frozen standings, JSON

/** Past this the board stops being readable on a phone. */
const MAX_SHOWN = 25
const MEDALS = ['🥇', '🥈', '🥉']
const place = (n: number) => MEDALS[n] ?? `${n + 1}.`

const unix = (ms: number) => Math.floor(ms / 1000)

export function raceStart(): number {
  return Number(settings.get(START_KEY)) || DEFAULT_RACE_START
}
export function setRaceStart(at: number) {
  settings.set(START_KEY, String(at))
}

/** Everyone entered, with whatever rank the last poll saw on their race account. */
export function currentRacers(guild?: Guild): Racer[] {
  return raceEntries.all().map((entry) => {
    // An account unlinked after entering falls back to their main, if any.
    const account = accounts.byPuuid(entry.puuid) ?? accounts.mainFor(entry.discord_id)
    const member = guild?.members.cache.get(entry.discord_id)
    return {
      discordId: entry.discord_id,
      name: member?.displayName ?? (account ? account.game_name : 'Unknown'),
      riotId: account ? riotId(account) : 'no account linked',
      joinedAt: entry.joined_at,
      rank: account ? ranks.get(account.puuid, QUEUE.solo) : undefined,
    }
  })
}

type FinalRow = { discordId: string; name: string; riotId: string; rank: string; tier: string | null; games: number }
type Final = { at: number; rows: FinalRow[] }

function frozen(): Final | undefined {
  const raw = settings.get(FINAL_KEY)
  return raw ? (JSON.parse(raw) as Final) : undefined
}

// ---------------------------------------------------------------- embeds

/** The announcement. Kept separate from the board so it never changes under people. */
export function announcementEmbed(start = raceStart()): EmbedBuilder {
  return baseEmbed()
    .setColor(GOLD)
    .setTitle('🏁 The Iron IV Race')
    .setDescription(
      "The season's over, and Ranked Rush sends **everyone back to Iron IV**. Challenger, Bronze, doesn't matter: same starting line.\n\n" +
        `### Highest Solo/Duo rank when January ends wins.`,
    )
    .addFields(
      {
        name: 'How it works',
        value: [
          '• Press **🏁 Join the race** below. You race on your main account. Want another one? `/race join account:`',
          '• Not linked yet? `/register riot-id:Name#TAG` first.',
          `• Starts with the new season (expected <t:${unix(start)}:D>). Ends <t:${unix(RACE_END) - 1}:F>.`,
          '• Solo/Duo only. Highest tier, then division, then LP. A tie goes to whoever got there in fewer games.',
        ].join('\n'),
      },
      {
        name: 'Who it’s for',
        value:
          'Everyone can enter. It’s built for our **Diamond+** players: your MMR carries over, so the climb back is quick and the top of the board comes down to who grinds January best.\n' +
          'Everyone else: it’s the one month a year you can finish above your captain.',
      },
      { name: 'Reward', value: 'TBD. Announced before the deadline.' },
      {
        name: 'Standings',
        value: 'Live board below, updated every 30 minutes. `/race` shows it anywhere in the server.',
      },
    )
}

/** The live board. Changes with the phase: entrants, then standings, then final. */
export function boardEmbed(racers: Racer[], now = Date.now(), start = raceStart()): EmbedBuilder {
  const phase = racePhase(now, start)
  const embed = baseEmbed().setTitle('🏁 Iron IV Race standings')
  const final = phase === 'over' ? frozen() : undefined

  if (final) {
    embed.setColor(tierColour(final.rows[0]?.tier)).setDescription(
      `### Race over\n-# Final standings, read at <t:${unix(final.at)}:f>.`,
    )
    addLines(
      embed,
      final.rows.map((r, n) => `${place(n)} **${r.name}** — **${r.rank}** *(${r.riotId})* — ${r.games} games`),
    )
    return embed
  }

  if (phase === 'signup') {
    embed
      .setColor(GOLD)
      .setDescription(
        `### Starts with the new season, expected <t:${unix(start)}:D>\n` +
          `${racers.length} entered so far. Ends <t:${unix(RACE_END) - 1}:R>.`,
      )
    if (racers.length) {
      addLines(
        embed,
        racers.map((r) => `• **${r.name}** — ${r.riotId}`),
        'Entered',
      )
    } else {
      embed.addFields({ name: 'Entered', value: 'Nobody yet. Be first.' })
    }
    return embed
  }

  const { placed, unplaced } = raceStandings(racers, start)
  const leader = placed[0]
  embed
    .setColor(leader ? tierColour(leader.rank?.tier) : GOLD)
    .setDescription(
      `### ${leader ? `${leader.name} leads on ${rankLabel(leader.rank)}` : 'Nobody has a ranked game in yet'}\n` +
        `Ends <t:${unix(RACE_END) - 1}:R>. ${freshness(racers)}`,
    )
  if (placed.length) {
    addLines(
      embed,
      placed.map(
        (r, n) => `${place(n)} **${r.name}** — **${rankLabel(r.rank)}** — ${gamesPlayed(r)} game${gamesPlayed(r) === 1 ? '' : 's'}`,
      ),
    )
  }
  if (unplaced.length) {
    embed.addFields({
      name: 'Entered, no rank yet',
      value: unplaced.map((r) => r.name).join(' · ').slice(0, 1024),
    })
  }
  return embed
}

function addLines(embed: EmbedBuilder, lines: string[], firstName = 'Top of the race') {
  const shown = lines.slice(0, MAX_SHOWN)
  for (let n = 0; n < shown.length; n += 10) {
    const chunk = shown.slice(n, n + 10)
    embed.addFields({
      name: n === 0 ? firstName : `Places ${n + 1}–${n + chunk.length}`,
      value: chunk.join('\n').slice(0, 1024),
    })
  }
  if (lines.length > shown.length) {
    embed.addFields({ name: 'Further down', value: `${lines.length - shown.length} more. Run \`/race\` to find yourself.` })
  }
}

function freshness(racers: Racer[]): string {
  const stamps = racers.map((r) => r.rank?.updated_at ?? 0).filter(Boolean)
  if (!stamps.length) return ''
  return `Ranks checked <t:${unix(Math.max(...stamps))}:R>.`
}

export function raceButtons(disabled = false) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(JOIN).setLabel('Join the race').setEmoji('🏁').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(LEAVE).setLabel('Leave').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  )
}

// ---------------------------------------------------------------- draft mode

const DRAFT_KEY = 'race_draft'
const isDraft = () => settings.get(DRAFT_KEY) === '1'
const DRAFT_NOTE = '-# 📝 **Draft for staff review.** Not live yet, so the buttons are switched off.'

/** A made-up mid-race board, shown under the real one while in draft so reviewers see both states. */
export function exampleBoardEmbed(): EmbedBuilder {
  const at = Date.UTC(2027, 0, 20, 12)
  const rank = (tier: string | null, division: string | null, lp: number, wins: number, losses: number) => ({
    tier, division, lp, wins, losses, updated_at: at - 12 * 60_000,
  })
  const sample: Racer[] = [
    { discordId: '1', name: 'Player A', riotId: 'A#EUW', joinedAt: 0, rank: rank('MASTER', 'I', 112, 70, 48) },
    { discordId: '2', name: 'Player B', riotId: 'B#EUW', joinedAt: 1, rank: rank('DIAMOND', 'II', 45, 61, 40) },
    { discordId: '3', name: 'Player C', riotId: 'C#EUW', joinedAt: 2, rank: rank('DIAMOND', 'II', 45, 80, 62) },
    { discordId: '4', name: 'Player D', riotId: 'D#EUW', joinedAt: 3, rank: rank('EMERALD', 'I', 80, 33, 25) },
    { discordId: '5', name: 'Player E', riotId: 'E#EUW', joinedAt: 4 },
  ]
  return boardEmbed(sample, at, DEFAULT_RACE_START).setTitle('Example: the board mid-race (made-up players)')
}

function boardBody(guild: Guild) {
  const over = racePhase(Date.now(), raceStart()) === 'over'
  const draft = isDraft()
  return {
    embeds: draft ? [boardEmbed(currentRacers(guild)), exampleBoardEmbed()] : [boardEmbed(currentRacers(guild))],
    components: over ? [] : [raceButtons(draft)],
  }
}

// ---------------------------------------------------------------- joining

/** Shared by the button and `/race join`. Returns the line to show the person. */
export function joinRace(discordId: string, puuid?: string): string {
  const account = puuid ? accounts.byPuuid(puuid) : accounts.mainFor(discordId)
  if (!account || account.discord_id !== discordId) {
    return puuid
      ? 'That is not one of your linked accounts.'
      : 'Link your account first with `/register riot-id:Name#TAG`, then join.'
  }

  const existing = raceEntries.get(discordId)
  const phase = racePhase(Date.now(), raceStart())
  if (phase === 'over') return 'The race is over. See you next season.'
  if (existing && existing.puuid !== account.puuid && phase === 'live') {
    const current = accounts.byPuuid(existing.puuid)
    return `You're already racing on **${current ? riotId(current) : 'another account'}**. Accounts are locked once the race starts.`
  }
  if (existing?.puuid === account.puuid) return `You're already in, racing on **${riotId(account)}**.`

  raceEntries.join(discordId, account.puuid)
  return existing
    ? `Switched: you're now racing on **${riotId(account)}**.`
    : `You're in, racing on **${riotId(account)}** (${opggLink(account.game_name, account.tag_line)}). Good luck.`
}

export function leaveRace(discordId: string): string {
  return raceEntries.leave(discordId) ? "You've left the race." : "You weren't in the race."
}

export async function handleRaceButton(i: ButtonInteraction) {
  const message = i.customId === JOIN ? joinRace(i.user.id) : leaveRace(i.user.id)
  await i.reply({ content: message, flags: MessageFlags.Ephemeral })
  if (i.guild) await refreshRaceBoard(i.guild).catch((err) => console.error('[race] refresh:', err))
}

// ---------------------------------------------------------------- the channel

/** The race channel: `RACE_CHANNEL` (default "race"), else any text channel named like one. */
export async function findRaceChannel(guild: Guild): Promise<TextChannel | undefined> {
  await guild.channels.fetch()
  const text = guild.channels.cache.filter((c) => c.type === ChannelType.GuildText)
  const exact = text.find((c) => c.name === config.raceChannel)
  return (exact ?? text.find((c) => c.name.includes('race'))) as TextChannel | undefined
}

function storedBoard() {
  const [channelId, announcementId, boardId] = (settings.get(BOARD_KEY) ?? '').split(':')
  return channelId && announcementId && boardId ? { channelId, announcementId, boardId } : undefined
}

/**
 * Puts the announcement and the board in `channel`. Re-running edits the same
 * two messages in place; posting to another channel starts afresh there.
 */
export async function postRace(guild: Guild, channel: TextChannel, options: { draft?: boolean } = {}) {
  await guild.members.fetch().catch(() => {})
  settings.set(DRAFT_KEY, options.draft ? '1' : '')
  const announcement = { content: options.draft ? DRAFT_NOTE : '', embeds: [announcementEmbed()], components: [] }
  const board = boardBody(guild)

  const stored = storedBoard()
  if (stored?.channelId === channel.id) {
    const a = await channel.messages.fetch(stored.announcementId).catch(() => undefined)
    const b = await channel.messages.fetch(stored.boardId).catch(() => undefined)
    if (a && b) {
      await a.edit(announcement)
      await b.edit(board)
      return { edited: true }
    }
  }

  const a = await channel.send(options.draft ? announcement : { embeds: announcement.embeds })
  const b = await channel.send(board)
  settings.set(BOARD_KEY, `${channel.id}:${a.id}:${b.id}`)
  return { edited: false }
}

/** Edits the live board in place. Does nothing until `/race post` has put one up. */
export async function refreshRaceBoard(guild: Guild) {
  const stored = storedBoard()
  if (!stored) return
  const channel = guild.channels.cache.get(stored.channelId) ?? (await guild.channels.fetch(stored.channelId).catch(() => null))
  if (!channel || channel.type !== ChannelType.GuildText) return
  const board = await channel.messages.fetch(stored.boardId).catch(() => undefined)
  if (!board) return
  await board.edit(boardBody(guild))
}

/**
 * On startup: if the race has never been posted, put it up in the race channel
 * as a draft for staff to review. `/race post` makes it live later.
 */
export async function postDraftIfNew(guild: Guild) {
  if (storedBoard()) return
  const channel = await findRaceChannel(guild)
  if (!channel) {
    console.log(`[race] No race channel (looked for #${config.raceChannel}); draft not posted.`)
    return
  }
  await postRace(guild, channel, { draft: true })
  console.log(`[race] Draft posted in #${channel.name} for review.`)
}

/** Freezes the standings and announces the winners. Runs once, just after the deadline. */
async function finishRace(guild: Guild) {
  await guild.members.fetch().catch(() => {})
  // One last read of every race account, so the result is not up to 30 minutes
  // behind. A dead Riot key just means the last poll's ranks stand.
  for (const entry of raceEntries.all()) {
    const account = accounts.byPuuid(entry.puuid)
    if (account) await syncAccount(account).catch((err) => console.error('[race] final read:', err))
  }
  const { placed } = raceStandings(currentRacers(guild), raceStart())
  const final: Final = {
    at: Date.now(),
    rows: placed.map((r) => ({
      discordId: r.discordId,
      name: r.name,
      riotId: r.riotId,
      rank: rankLabel(r.rank),
      tier: r.rank?.tier ?? null,
      games: gamesPlayed(r),
    })),
  }
  settings.set(FINAL_KEY, JSON.stringify(final))
  await refreshRaceBoard(guild)

  const stored = storedBoard()
  const channel = stored
    ? ((await guild.channels.fetch(stored.channelId).catch(() => null)) as TextChannel | null)
    : await findRaceChannel(guild)
  if (!channel) return

  const podium = final.rows.slice(0, 3)
  await channel.send({
    content: podium.length ? podium.map((r, n) => `${MEDALS[n]} <@${r.discordId}>`).join('  ') : undefined,
    embeds: [
      baseEmbed()
        .setColor(tierColour(podium[0]?.tier))
        .setTitle('🏆 The Iron IV Race is over')
        .setDescription(
          podium.length
            ? `**${podium[0]!.name}** wins on **${podium[0]!.rank}**.\n\n` +
                podium.map((r, n) => `${MEDALS[n]} **${r.name}** — ${r.rank} *(${r.riotId})* — ${r.games} games`).join('\n') +
                `\n\n${final.rows.length} placed. Full standings on the board above.`
            : 'Nobody finished with a rank. Next time.',
        ),
    ],
  })
}

/** Keeps the board current and calls the result at the deadline. */
export function startRace(client: Client) {
  const tick = async () => {
    const guild = client.guilds.cache.get(config.guildId)
    if (!guild) return
    if (racePhase(Date.now(), raceStart()) === 'over' && !frozen()) {
      await finishRace(guild)
      return
    }
    await refreshRaceBoard(guild)
  }
  // Ranks only move with the 30-minute poll; a few minutes behind it is plenty.
  setInterval(() => tick().catch((err) => console.error('[race] failed:', err)), 5 * 60_000)
  setTimeout(() => {
    const guild = client.guilds.cache.get(config.guildId)
    const first = guild ? postDraftIfNew(guild) : Promise.resolve()
    first.then(tick).catch((err) => console.error('[race] failed:', err))
  }, 60_000)
}
