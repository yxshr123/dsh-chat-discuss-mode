/**
 * chat-discuss-mode — Host half.
 *
 * Per-Session working mode (`chat` | `discuss`) that selects which mode block
 * is appended to the shared base prompt and injected as one system-prompt
 * section. The mode is a user decision only: the plugin exposes one slash
 * command (`/mode`) and no Agent tool.
 *
 * State is folded from the committed command events of the Session log, so it
 * survives resume/fork/restart without any plugin-private Session event type.
 * The fold is published as a client-visible projection (`chat-discuss-mode`)
 * that the Client half's picker renders.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Package directory, used to locate the default `prompts/` folder. */
const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))

/** Projection key shared with the Client half. */
const PROJECTION_KEY = 'chat-discuss-mode'
/** System-prompt section name (unique across plugins). */
const SECTION_NAME = 'chat-discuss-mode'
/** Slash-command name. */
const COMMAND_NAME = 'mode'
/** Supported modes, in menu order. */
const MODES = ['chat', 'discuss']
/** Human-readable labels used by the command output. */
const MODE_LABELS = {
  chat: '聊天（Chat）· 灵感与搜索',
  discuss: '讨论（Discuss）· 方案与落地',
}

/**
 * The projection machinery only calls `.parse()` on a definition's schemas, so
 * a pass-through validator keeps this bundle free of a `zod` dependency while
 * satisfying the runtime contract. State is authored and folded here only.
 */
const PASSTHROUGH_SCHEMA = { parse: (value) => value }

/** Reference-stable wire views: the drive compares successive views with Object.is. */
const VIEW_CACHE = new WeakMap()

export const inject = ['systemPrompt', 'sessionProjections']

/** Normalize a raw `/mode` argument; `undefined` when it names no known mode. */
function parseModeArgument(rawInput) {
  if (typeof rawInput !== 'string') return undefined
  const value = rawInput.trim().toLowerCase().replace(/^["'`]|["'`]$/g, '')
  if (value === '') return undefined
  return MODES.includes(value) ? value : undefined
}

/** Read one prompt file, failing loudly on a missing or empty file. */
function readPromptFile(directory, stem) {
  const file = join(directory, `${stem}.md`)
  if (!existsSync(file)) {
    throw new Error(`chat-discuss-mode: prompt file not found: ${file}`)
  }
  const text = readFileSync(file, 'utf8').trim()
  if (text === '') {
    throw new Error(`chat-discuss-mode: prompt file is empty: ${file}`)
  }
  return text
}

/**
 * Resolve and validate the plugin row config.
 * @param config - raw `config` mapping from `cordis.patch.yml`.
 * @returns validated config plus the loaded prompt texts.
 */
function resolveConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}

  const defaultMode = raw.defaultMode ?? 'chat'
  if (!MODES.includes(defaultMode)) {
    throw new Error(
      `chat-discuss-mode: defaultMode must be one of ${MODES.join(' | ')}, got ${JSON.stringify(defaultMode)}`,
    )
  }

  const directory = raw.promptDir === undefined || raw.promptDir === null
    ? join(PACKAGE_DIR, 'prompts')
    : (isAbsolute(raw.promptDir) ? raw.promptDir : resolve(process.cwd(), raw.promptDir))

  const prompts = {
    base: readPromptFile(directory, 'base'),
    chat: readPromptFile(directory, 'chat'),
    discuss: readPromptFile(directory, 'discuss'),
  }

  return { defaultMode, directory, prompts }
}

/** Compose the final prompt for one mode: shared base, then the mode block. */
function assemblePrompt(prompts, defaultMode, mode) {
  const modeBlock = prompts[mode] ?? prompts[defaultMode]
  return `${prompts.base}\n\n${modeBlock}`
}

/** Section order right after the plan policy. */
function resolveSectionOrder(ctx) {
  try {
    return ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 10
  } catch {
    return 510
  }
}

/**
 * Register the mode.
 * @param ctx - plugin scope.
 * @param rawConfig - plugin row config from `cordis.patch.yml`.
 */
export async function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)

  /** The awaited projection handle; the section falls back to `defaultMode` until it exists. */
  let projection

  const currentMode = (session) => {
    if (session === undefined) return config.defaultMode
    const state = projection?.stateOf(session)
    return state !== undefined && MODES.includes(state.mode) ? state.mode : config.defaultMode
  }

  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: resolveSectionOrder(ctx),
    text: (context) => {
      if (context.agent === undefined) return ''
      const mode = currentMode(context.agent.session)
      return assemblePrompt(config.prompts, config.defaultMode, mode)
    },
  })

  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      definitionId: '@local/chat-discuss-mode',
      name: COMMAND_NAME,
      description: 'Switch this conversation between chat (灵感与搜索) and discuss (方案与落地)',
      input: { hint: '[chat|discuss]', attachments: false },
      handler: ({ agent, rawInput }) => {
        const requested = parseModeArgument(rawInput)
        const typed = typeof rawInput === 'string' && rawInput.trim() !== ''
        if (typed && requested === undefined) {
          return {
            kind: 'error',
            text: `未知模式 "${rawInput.trim()}"，可用：/mode chat 或 /mode discuss。`,
          }
        }
        if (requested === undefined) {
          const mode = currentMode(agent?.session)
          return {
            kind: 'success',
            text: `当前模式：${MODE_LABELS[mode]}。使用 /mode chat 或 /mode discuss 切换。`,
          }
        }
        return { kind: 'success', text: `模式已切换：${MODE_LABELS[requested]}。` }
      },
    })
  })

  projection = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 1,
    stateSchema: PASSTHROUGH_SCHEMA,
    init: () => ({ mode: config.defaultMode, chosen: false, running: null }),
    apply: (state, event) => {
      if (event.type === 'command/run' && event.data.name === COMMAND_NAME) {
        const wanted = parseModeArgument(event.data.args)
        if (wanted === undefined) return state
        return { ...state, running: { commandId: event.data.commandId, wanted } }
      }
      if (event.type === 'command/done' && event.data.commandId === state.running?.commandId) {
        if (event.data.kind !== 'success') return { ...state, running: null }
        return { mode: state.running.wanted, chosen: true, running: null }
      }
      return state
    },
    wire: {
      viewSchema: PASSTHROUGH_SCHEMA,
      view: (state) => {
        let view = VIEW_CACHE.get(state)
        if (view === undefined) {
          view = { mode: state.mode, chosen: state.chosen === true }
          VIEW_CACHE.set(state, view)
        }
        return view
      },
    },
  })
}
