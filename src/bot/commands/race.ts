/**
 * /race — the Iron IV race (highest Solo/Duo rank at the end of January 2027).
 *
 * Everything real lives in ../race.ts; this is the slash-command front door.
 */

import { ChannelType, MessageFlags, SlashCommandBuilder, type TextChannel } from 'discord.js'
import { accounts, riotId } from '../db.js'
import {
  boardEmbed,
  currentRacers,
  findRaceChannel,
  joinRace,
  leaveRace,
  postRace,
  raceStart,
  refreshRaceBoard,
  setRaceStart,
} from '../race.js'
import { parseRaceDate } from '../raceRules.js'
import { isStaff } from '../util.js'
import type { Command } from './types.js'

export const race: Command = {
  data: new SlashCommandBuilder()
    .setName('race')
    .setDescription('The Iron IV race: highest Solo/Duo rank at the end of January')
    .addSubcommand((s) => s.setName('board').setDescription('Show the race standings'))
    .addSubcommand((s) =>
      s
        .setName('join')
        .setDescription('Enter the race (on your main, or pick another linked account)')
        .addStringOption((o) =>
          o.setName('account').setDescription('Which of your accounts to race on').setAutocomplete(true),
        ),
    )
    .addSubcommand((s) => s.setName('leave').setDescription('Drop out of the race'))
    .addSubcommand((s) =>
      s
        .setName('post')
        .setDescription('Staff: post or update the race announcement and live board')
        .addBooleanOption((o) =>
          o.setName('draft').setDescription('Post as a draft for review, buttons off (default: live)'),
        )
        .addChannelOption((o) =>
          o
            .setName('channel')
            .setDescription('Where to post it (defaults to the race channel)')
            .addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('start')
        .setDescription('Staff: set the day the new ranked season started')
        .addStringOption((o) =>
          o.setName('date').setDescription('UK date, like 2027-01-08').setRequired(true),
        ),
    ),

  async autocomplete(i) {
    const typed = i.options.getFocused().toLowerCase()
    await i.respond(
      accounts
        .forUser(i.user.id)
        .filter((a) => riotId(a).toLowerCase().includes(typed))
        .slice(0, 25)
        .map((a) => ({ name: `${riotId(a)}${a.is_main ? ' (main)' : ''}`.slice(0, 100), value: a.puuid })),
    )
  },

  async execute(i) {
    if (!i.guild) return
    const sub = i.options.getSubcommand()

    if (sub === 'board') {
      await i.deferReply()
      await i.guild.members.fetch().catch(() => {})
      await i.editReply({ embeds: [boardEmbed(currentRacers(i.guild))] })
      return
    }

    if (sub === 'join' || sub === 'leave') {
      const message =
        sub === 'join' ? joinRace(i.user.id, i.options.getString('account') ?? undefined) : leaveRace(i.user.id)
      await i.reply({ content: message, flags: MessageFlags.Ephemeral })
      await refreshRaceBoard(i.guild).catch((err) => console.error('[race] refresh:', err))
      return
    }

    if (!isStaff(i.member as never)) {
      await i.reply({ content: 'Staff only.', flags: MessageFlags.Ephemeral })
      return
    }

    if (sub === 'start') {
      const at = parseRaceDate(i.options.getString('date', true))
      if (at === undefined) {
        await i.reply({ content: 'Give the date as YYYY-MM-DD, like 2027-01-08.', flags: MessageFlags.Ephemeral })
        return
      }
      setRaceStart(at)
      await i.reply({
        content: `Race start set to <t:${Math.floor(at / 1000)}:D>. The board counts ranks from then.`,
        flags: MessageFlags.Ephemeral,
      })
      await refreshRaceBoard(i.guild).catch((err) => console.error('[race] refresh:', err))
      return
    }

    // post
    await i.deferReply({ flags: MessageFlags.Ephemeral })
    const channel = (i.options.getChannel('channel') as TextChannel | null) ?? (await findRaceChannel(i.guild))
    if (!channel) {
      await i.editReply('No race channel found. Pass `channel:` to choose one.')
      return
    }
    const draft = i.options.getBoolean('draft') ?? false
    const { edited } = await postRace(i.guild, channel, { draft })
    await i.editReply(
      `${edited ? 'Updated' : 'Posted'} the race in ${channel}${draft ? ' as a draft' : ', live'}. Start date on the board: <t:${Math.floor(raceStart() / 1000)}:D> (change with \`/race start\`).`,
    )
  },
}
