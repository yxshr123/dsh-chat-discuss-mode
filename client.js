/**
 * chat-discuss-mode — Client half.
 *
 * Two seats render the same picker:
 * - `conversation.hero.options` (the New Session row): the menu opens by itself
 *   on a conversation whose mode was never chosen, which is the "pick a mode
 *   when starting a conversation" trigger.
 * - `conversation.input.left` (the composer tool row): a compact chip that
 *   shows the folded mode and switches it at any time.
 *
 * The chip renders the Host projection `chat-discuss-mode` (committed state),
 * never client optimism: copying a mode only executes `/mode <mode>`, and the
 * Host's command events drive the fold that repaints the chip.
 */
window.__ModuleLoader__.load({
  id: '@local/chat-discuss-mode',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'chat-discuss-mode'
    const PROJECTION_KEY = 'chat-discuss-mode'
    const HERO_SLOT = 'conversation.hero.options'
    const LEFT_SLOT = 'conversation.input.left'

    const MODES = [
      { mode: 'chat', glyph: '💬', title: '聊天模式 (Chat)', hint: '灵感与搜索' },
      { mode: 'discuss', glyph: '🛠️', title: '讨论模式 (Discuss)', hint: '方案与落地' },
    ]

    const DICTIONARIES = {
      zh: {
        'menu.title': '选择对话模式',
        'trigger.hero': '模式：{mode}',
        'trigger.left': '{mode}',
        'trigger.aria': '当前模式：{mode}，点击切换',
        'mode.chat.short': '聊天',
        'mode.discuss.short': '讨论',
        'error.prefix': '模式切换失败：',
        'error.noRemote': '命令通道不可用（remote.commands 缺失）',
        'error.unknownCommand': '未找到 /mode 命令，请确认插件已启用',
        'error.command': '命令执行失败',
      },
      en: {
        'menu.title': 'Choose a conversation mode',
        'trigger.hero': 'Mode: {mode}',
        'trigger.left': '{mode}',
        'trigger.aria': 'Current mode: {mode}. Click to switch',
        'mode.chat.short': 'Chat',
        'mode.discuss.short': 'Discuss',
        'error.prefix': 'Could not switch mode: ',
        'error.noRemote': 'command channel unavailable (remote.commands missing)',
        'error.unknownCommand': '/mode not found — is the plugin enabled?',
        'error.command': 'command failed',
      },
    }

    /** Sessions whose hero menu was already auto-opened in this page. */
    const autoOpened = new Set()

    const CSS = `
.cdm-seat { position: relative; display: inline-flex; align-items: center; }
.cdm-trigger { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, CanvasText 22%, transparent); background: color-mix(in srgb, CanvasText 8%, transparent);
  color: inherit; font: inherit; font-size: 12px; line-height: 1.7; cursor: pointer; white-space: nowrap; }
.cdm-trigger:hover { background: color-mix(in srgb, CanvasText 16%, transparent); }
.cdm-trigger[disabled] { opacity: .6; cursor: default; }
.cdm-caret { opacity: .7; font-size: 10px; }
.cdm-menu { position: absolute; left: 0; z-index: 40; min-width: 232px; padding: 6px; display: flex;
  flex-direction: column; gap: 2px; border-radius: 10px; border: 1px solid color-mix(in srgb, CanvasText 22%, transparent);
  background: Canvas; color: CanvasText; box-shadow: 0 10px 28px rgba(0, 0, 0, .38); }
.cdm-menu--up { bottom: calc(100% + 6px); }
.cdm-menu--down { top: calc(100% + 6px); }
.cdm-menu-title { padding: 4px 8px 6px; font-size: 11px; opacity: .65; }
.cdm-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 8px;
  background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.cdm-item:hover { background: color-mix(in srgb, CanvasText 12%, transparent); }
.cdm-item[disabled] { opacity: .6; cursor: default; }
.cdm-item-glyph { font-size: 14px; line-height: 1; }
.cdm-item-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.cdm-item-title { font-size: 12px; }
.cdm-item-hint { font-size: 11px; opacity: .62; }
.cdm-item-check { margin-left: auto; font-size: 12px; opacity: .8; }
.cdm-error { max-width: 260px; margin-left: 6px; font-size: 11px; color: #ff8a7a; }
`

    /**
     * Install the seat stylesheet. Prefers the Client `styles` service when the
     * loader exposes one and otherwise appends one idempotent `<style>` element,
     * so the seats stay styled on shells that do not hand the service out.
     * @returns disposer for the plugin scope.
     */
    function installStyles(ctx) {
      const styleService = typeof ctx.get === 'function' ? ctx.get('styles') : undefined
      if (styleService !== undefined && styleService !== null && typeof styleService.insert === 'function') {
        const dispose = styleService.insert(CSS)
        return typeof dispose === 'function' ? dispose : () => {}
      }
      const STYLE_ID = 'chat-discuss-mode.styles'
      if (typeof document === 'undefined' || document.head === null) return () => {}
      if (document.getElementById(STYLE_ID) !== null) return () => {}
      const element = document.createElement('style')
      element.id = STYLE_ID
      element.textContent = CSS
      document.head.appendChild(element)
      return () => {
        if (element.parentNode !== null) element.parentNode.removeChild(element)
      }
    }

    /** Translate with a graceful fallback when the locale seat is missing. */
    function translate(t, key, params) {
      const fallback = (DICTIONARIES.zh[key] ?? key)
      let text = fallback
      if (typeof t === 'function') {
        const translated = t(key, params)
        if (typeof translated === 'string' && translated !== '' && translated !== key) text = translated
      }
      if (params !== undefined) {
        for (const [name, value] of Object.entries(params)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    }

    /** Execute the Host slash command that commits one mode choice. */
    async function executeMode(ctx, sessionId, mode) {
      // `remote.commands` is a nested Client service: it only resolves on the
      // context when the plugin declares it in `inject` (declared below), so a
      // bare `ctx.get('remote')` proxy would throw on `.commands` access.
      const remote = ctx.remote !== undefined ? ctx.remote : ctx.get('remote')
      const commands = remote === undefined || remote === null ? undefined : remote.commands
      if (commands === undefined || typeof commands.execute !== 'function') {
        return DICTIONARIES.zh['error.noRemote']
      }
      try {
        const result = await commands.execute(sessionId, `/mode ${mode}`, [])
        if (result === undefined || result === null || result.ok !== true) {
          const error = result === undefined || result === null ? undefined : result.error
          const code = error !== undefined && error !== null && typeof error.code === 'string' ? ` (${error.code})` : ''
          return `${error !== undefined && error !== null && error.message ? error.message : DICTIONARIES.zh['error.command']}${code}`
        }
        if (result.value === undefined) return DICTIONARIES.zh['error.unknownCommand']
        return null
      } catch (reason) {
        return reason instanceof Error ? reason.message : String(reason)
      }
    }

    function ModePicker(props) {
      const { variant, sessionId, setMode, useProjection, t } = props

      const projection = typeof useProjection === 'function' ? useProjection(PROJECTION_KEY) : undefined
      const pending = projection === undefined
      const mode = projection !== undefined && projection.mode === 'discuss' ? 'discuss' : 'chat'
      const chosen = projection !== undefined && projection.chosen === true

      const [open, setOpen] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const seatRef = React.useRef(null)

      // The hero seat is the "pick a mode when starting a conversation" trigger:
      // open the menu once per Session, until a mode has been chosen.
      React.useEffect(() => {
        if (variant !== 'hero' || pending || chosen) return
        const key = String(sessionId)
        if (autoOpened.has(key)) return
        autoOpened.add(key)
        setOpen(true)
      }, [variant, pending, chosen, sessionId])

      // Dismiss on outside press / Escape.
      React.useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          const seat = seatRef.current
          if (seat !== null && event.target instanceof Node && seat.contains(event.target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [open])

      const current = MODES.find((entry) => entry.mode === mode) ?? MODES[0]
      const currentShort = translate(t, `mode.${current.mode}.short`)
      const triggerText = variant === 'hero'
        ? translate(t, 'trigger.hero', { mode: currentShort })
        : translate(t, 'trigger.left', { mode: currentShort })

      const choose = (next) => {
        if (busy) return
        setBusy(true)
        setError(null)
        Promise.resolve(setMode(next)).then((failure) => {
          setBusy(false)
          if (typeof failure === 'string' && failure !== '') setError(`${translate(t, 'error.prefix')}${failure}`)
          else setOpen(false)
        }, (reason) => {
          setBusy(false)
          setError(`${translate(t, 'error.prefix')}${reason instanceof Error ? reason.message : String(reason)}`)
        })
      }

      return h('div', { ref: seatRef, className: `cdm-seat cdm-seat--${variant}` },
        h('button', {
          type: 'button',
          className: 'cdm-trigger',
          disabled: busy,
          title: translate(t, 'trigger.aria', { mode: currentShort }),
          'aria-label': translate(t, 'trigger.aria', { mode: currentShort }),
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          onClick: () => setOpen((value) => !value),
        },
          h('span', { className: 'cdm-glyph', 'aria-hidden': true }, current.glyph),
          h('span', null, triggerText),
          h('span', { className: 'cdm-caret', 'aria-hidden': true }, '▾'),
        ),
        open
          ? h('div', {
              className: `cdm-menu ${variant === 'hero' ? 'cdm-menu--down' : 'cdm-menu--up'}`,
              role: 'menu',
              'aria-label': translate(t, 'menu.title'),
            },
              h('div', { className: 'cdm-menu-title', role: 'presentation' }, translate(t, 'menu.title')),
              MODES.map((entry) => h('button', {
                key: entry.mode,
                type: 'button',
                role: 'menuitemradio',
                className: 'cdm-item',
                'aria-checked': entry.mode === mode,
                disabled: busy,
                onClick: () => choose(entry.mode),
              },
                h('span', { className: 'cdm-item-glyph', 'aria-hidden': true }, entry.glyph),
                h('span', { className: 'cdm-item-text' },
                  h('span', { className: 'cdm-item-title' }, entry.title),
                  h('span', { className: 'cdm-item-hint' }, entry.hint),
                ),
                entry.mode === mode ? h('span', { className: 'cdm-item-check', 'aria-hidden': true }, '✓') : null,
              )),
            )
          : null,
        error === null ? null : h('div', { className: 'cdm-error', role: 'status', title: error }, error),
      )
    }

    /** Stable component identities per seat (variant is baked in). */
    const HeroSeat = (props) => h(ModePicker, Object.assign({}, props, { variant: 'hero' }))
    const ComposerChip = (props) => h(ModePicker, Object.assign({}, props, { variant: 'left' }))

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        ctx.effect(() => installStyles(ctx), 'chat-discuss-mode: styles')

        const locale = ctx.locale
        if (locale !== undefined && locale !== null && typeof locale.register === 'function') {
          ctx.effect(() => {
            const dispose = locale.register(NS, DICTIONARIES)
            return typeof dispose === 'function' ? dispose : () => {}
          }, 'chat-discuss-mode: dictionaries')
        }

        const face = (sessionId) => ({
          sessionId,
          setMode: (mode) => executeMode(ctx, sessionId, mode),
        })

        ctx.slots.inject(HERO_SLOT, () => ctx.slots.register({
          name: HERO_SLOT,
          id: 'chat-discuss-mode.hero',
          order: 20,
          locale: NS,
          inject: face,
        }, HeroSeat))

        ctx.slots.inject(LEFT_SLOT, () => ctx.slots.register({
          name: LEFT_SLOT,
          id: 'chat-discuss-mode.chip',
          order: 20,
          locale: NS,
          inject: face,
        }, ComposerChip))
      },
    }
  },
})
