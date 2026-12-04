/**
 * Royal Bears bot.
 *
 * Slash commands are registered to the one guild, which makes them appear
 * instantly rather than taking up to an hour like global commands do.
 */

import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  REST,
  Routes,
  type Interaction,
} from 'discord.js'
import { config } from './config.js'
import { byName, commands } from './commands/index.js'
import { handleSetKeyModal, SETKEY_MODAL } from './commands/setkey.js'
import { handleScrimButton, isScrimButton } from './commands/scrim.js'
import { handleRoleButton, isRoleButton } from './roles.js'
import { onColourReactionAdd, onColourReactionRemove, syncColours } from './colours.js'
import {
  handleTicketButton,
  handleTicketMessage,
  isTicketButton,
  resumeTickets,
  startTicketNudges,
} from './tickets.js'
import { refreshPlayerDatabaseFor } from './playerDatabase.js'
import { startWeb } from './web.js'
import { onJoin } from './welcome.js'
import { loadChampions } from './ddragon.js'
import { applySeed } from './seed.js'
import { hasKey } from './riot.js'
import { startPolling } from './jobs/poll.js'
import { startWeekly } from './jobs/weekly.js'
import { startAttendance } from './jobs/attendance.js'
import { startDecay } from './jobs/decay.js'
import { handleRaceButton, isRaceButton, startRace } from './race.js'

// GuildMessages + MessageContent exist only so tryout tickets can read typed
// answers; MessageContent is a privileged intent switched on in the portal.
// GuildMessageReactions + the partials drive the #colours picker: without the
// partials, reactions on a message the bot has not cached are dropped silently.
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Reaction, Partials.User],
})

async function registerCommands(applicationId: string) {
  const rest = new REST().setToken(config.token)
  const body = commands.map((c) => c.data.toJSON())
  await rest.put(Routes.applicationGuildCommands(applicationId, config.guildId), { body })
  console.log(`Registered ${body.length} commands: ${commands.map((c) => c.data.name).join(', ')}`)
}

client.once(Events.ClientReady, async (ready) => {
  console.log(`Logged in as ${ready.user.tag}`)

  applySeed()
  await resumeTickets(client).catch((err) => console.error('Could not resume tryout tickets:', err))
  await refreshPlayerDatabaseFor(client)
  await syncColours(client).catch((err) => console.error('Could not sync the colour picker:', err))
  await loadChampions().catch((err) => console.error('Could not load champion list:', err))
  await registerCommands(ready.user.id)

  if (!hasKey()) {
    console.log('No Riot API key set yet — run /setkey in Discord to start tracking.')
  }

  startPolling(client)
  startWeekly(client)
  startAttendance(client)
  startDecay(client)
  startRace(client)
  startTicketNudges(client)
  startWeb(client)
  console.log(
    'Polling every 30 minutes. Weekly roundup Sundays 18:00, games check and decay check daily at 10:00, UK time.',
  )
})

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      await byName.get(interaction.commandName)?.autocomplete?.(interaction)
      return
    }
    if (interaction.isModalSubmit()) {
      if (interaction.customId === SETKEY_MODAL) await handleSetKeyModal(interaction)
      return
    }
    if (interaction.isButton()) {
      if (isScrimButton(interaction.customId)) await handleScrimButton(interaction)
      else if (isRoleButton(interaction.customId)) await handleRoleButton(interaction)
      else if (isTicketButton(interaction.customId)) await handleTicketButton(interaction)
      else if (isRaceButton(interaction.customId)) await handleRaceButton(interaction)
      return
    }
    if (!interaction.isChatInputCommand()) return

    const command = byName.get(interaction.commandName)
    if (!command) return
    await command.execute(interaction)
  } catch (err) {
    console.error(`Interaction "${'commandName' in interaction ? interaction.commandName : interaction.type}" failed:`, err)
    if (interaction.isRepliable()) {
      const message = 'Something went wrong running that. It has been logged.'
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: message }).catch(() => {})
      } else {
        await interaction.reply({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {})
      }
    }
  }
})

client.on(Events.GuildMemberAdd, (member) => {
  onJoin(member).catch((err) => console.error('[join]', err))
})

client.on(Events.MessageCreate, (message) => {
  handleTicketMessage(message).catch((err) => console.error('[tickets] message:', err))
})

client.on(Events.MessageReactionAdd, (reaction, user) => {
  onColourReactionAdd(reaction, user).catch((err) => console.error('[colours] add:', err))
})

client.on(Events.MessageReactionRemove, (reaction, user) => {
  onColourReactionRemove(reaction, user).catch((err) => console.error('[colours] remove:', err))
})

// Without a listener, a gateway error (a rate-limited member fetch, a dropped
// socket) is an unhandled 'error' event, which takes the whole process down.
client.on(Events.Error, (err) => console.error('[gateway] error:', err))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    console.log('\nShutting down.')
    client.destroy().finally(() => process.exit(0))
  })
}

client.login(config.token)
