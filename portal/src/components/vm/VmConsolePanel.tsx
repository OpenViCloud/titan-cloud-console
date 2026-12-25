import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useT } from '@/i18n/LanguageContext'
import { api } from '@/lib/api'
import { getConfig } from '@/lib/config'
import {
  closeMessage, consoleSocketUrl, newConsoleTicket, resizeFrame, ticketErrorMessage, type ConsoleMessage,
} from '@/lib/consoleSession'
import { runsAGuest, waitsOnStopDeleteOrSnapshot, type VmStateFields } from '@/lib/vmState'

// titan-ops features/vm/design.md#console-tab — a shell in the VM, in the browser. It never connects by itself:
// every session counts toward the tenant's five SSH and console sessions. Its box, buttons and scrollbar:
// titan-ops features/vm/design.md#console-screen.

type Phase = 'idle' | 'connecting' | 'connected' | 'closed'

// Where the terminal box sits: in its place on the page, over the whole window, or over the whole screen.
type Display = 'page' | 'expanded' | 'fullscreen'

const NORMAL_CLOSURE = 1000
const MIN_SCREEN_HEIGHT = 480
const SCROLLBACK_LINES = 5000

// Keyboard Lock is Chromium's alone, so the DOM types do not have it.
type KeyboardLock = { lock?: (keyCodes: string[]) => Promise<void> }

// xterm takes colours as strings, not CSS variables: read the token once, when the terminal is made.
function themeColor(token: string): string | undefined {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  return value === '' ? undefined : value
}

// Down to the bottom of the window, less what the page keeps below the box: the rest of the panel and the page's own
// bottom padding. Measured from the top of the page, so a scrolled page gets the same height.
function screenHeightIn(box: HTMLElement): number {
  const boxRect = box.getBoundingClientRect()
  const panel = box.closest('section')
  const belowInPanel = panel === null ? 0 : panel.getBoundingClientRect().bottom - boxRect.bottom
  const page = box.closest('main')
  const pagePadding = page === null ? 0 : Number.parseFloat(getComputedStyle(page).paddingBottom) || 0
  const top = boxRect.top + window.scrollY
  return Math.max(MIN_SCREEN_HEIGHT, Math.floor(window.innerHeight - top - belowInPanel - pagePadding))
}

function sendWhenOpen(socket: WebSocket | null, data: string | Uint8Array<ArrayBuffer>) {
  if (socket !== null && socket.readyState === WebSocket.OPEN) {
    socket.send(data)
  }
}

export function VmConsolePanel({ vm }: { vm: VmStateFields & { id: string } }) {
  const t = useT()
  const [phase, setPhase] = useState<Phase>('idle')
  const [message, setMessage] = useState<ConsoleMessage | null>(null)
  const [display, setDisplay] = useState<Display>('page')
  const [screenHeight, setScreenHeight] = useState(MIN_SCREEN_HEIGHT)
  const [history, setHistory] = useState<'scrolls' | 'none'>('none')
  const panelRef = useRef<HTMLElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const screenRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const disconnectedRef = useRef(false)
  const unmountedRef = useRef(false)

  useEffect(() => {
    unmountedRef.current = false
    // The browser also leaves full screen by itself (Esc, or a held Esc under a keyboard lock): the panel goes back then.
    const followFullScreen = () => {
      const inFullScreen = document.fullscreenElement != null && document.fullscreenElement === panelRef.current
      setDisplay(current => {
        if (inFullScreen) {
          return 'fullscreen'
        }
        return current === 'fullscreen' ? 'page' : current
      })
    }
    document.addEventListener('fullscreenchange', followFullScreen)
    return () => {
      unmountedRef.current = true
      document.removeEventListener('fullscreenchange', followFullScreen)
      const socket = socketRef.current
      if (socket !== null) {
        socket.onclose = null
        socket.close(NORMAL_CLOSURE)
        socketRef.current = null
      }
      terminalRef.current?.dispose()
      terminalRef.current = null
      fitRef.current = null
    }
  }, [])

  // One terminal for the life of the tab: a reconnect keeps what the last session showed. It opens once its screen is
  // shown, since xterm measures the character size when it opens.
  useLayoutEffect(() => {
    if (phase === 'idle' || terminalRef.current !== null || screenRef.current === null) {
      return
    }
    const created = new Terminal({
      cursorBlink: true,
      scrollback: SCROLLBACK_LINES,
      // xterm draws its slider at a fifth of the text colour; on black that is hard to find.
      theme: {
        scrollbarSliderBackground: themeColor('--color-terminal-slider'),
        scrollbarSliderHoverBackground: themeColor('--color-terminal-slider-hover'),
        scrollbarSliderActiveBackground: themeColor('--color-terminal-slider-active'),
      },
    })
    const fit = new FitAddon()
    created.loadAddon(fit)
    created.open(screenRef.current)
    const encoder = new TextEncoder()
    created.onData(data => sendWhenOpen(socketRef.current, encoder.encode(data)))
    // History to scroll: the normal buffer is in use and holds more lines than the rows. Never on the alternate screen
    // (vim, less), which xterm can leave a line longer than the rows after a resize, nor after clear; the scrollbar
    // shows only then (index.css).
    const followHistory = () => {
      const active = created.buffer.active
      setHistory(active.type === 'normal' && active.length > created.rows ? 'scrolls' : 'none')
    }
    created.onResize(({ cols, rows }) => {
      sendWhenOpen(socketRef.current, resizeFrame(cols, rows))
      followHistory()
    })
    created.onWriteParsed(followHistory)
    created.buffer.onBufferChange(followHistory)
    terminalRef.current = created
    fitRef.current = fit
  }, [phase])

  // In its place on the page, the box is as tall as the window allows; the panel's header grows with a reason line.
  useLayoutEffect(() => {
    const box = screenRef.current
    if (phase === 'idle' || display !== 'page' || box === null) {
      return
    }
    const measure = () => setScreenHeight(screenHeightIn(box))
    measure()
    window.addEventListener('resize', measure)
    const observer = new ResizeObserver(measure)
    if (headerRef.current !== null) {
      observer.observe(headerRef.current)
    }
    return () => {
      window.removeEventListener('resize', measure)
      observer.disconnect()
    }
  }, [phase, display])

  // Whatever changes the box's size (the window, Expand, full screen), the terminal takes it and the shell is told.
  useEffect(() => {
    const box = screenRef.current
    if (phase === 'idle' || box === null) {
      return
    }
    const observer = new ResizeObserver(() => fitRef.current?.fit())
    observer.observe(box)
    return () => observer.disconnect()
  }, [phase])

  async function connect() {
    setPhase('connecting')
    setMessage(null)
    disconnectedRef.current = false
    const ticket = newConsoleTicket()
    try {
      await api.post(`/v1/tenant/vms/${vm.id}/console-tickets`, { ticket })
    } catch (error) {
      let code: string | undefined
      if (isAxiosError(error)) {
        code = error.response?.data?.code
      }
      setMessage(ticketErrorMessage(code))
      setPhase(socketRef.current === null ? 'idle' : 'closed')
      return
    }

    // The tab closed while the ticket was on its way: a websocket opened now would hold a place nobody can close.
    if (unmountedRef.current) {
      return
    }
    const socket = new WebSocket(consoleSocketUrl(getConfig().apiBaseUrl, vm.id, ticket))
    socket.binaryType = 'arraybuffer'
    socketRef.current = socket
    let opened = false
    socket.onopen = () => {
      opened = true
      setPhase('connected')
      const term = terminalRef.current
      if (term !== null) {
        fitRef.current?.fit()
        socket.send(resizeFrame(term.cols, term.rows))
        term.focus()
      }
    }
    socket.onmessage = event => {
      if (typeof event.data === 'string') {
        terminalRef.current?.write(event.data)
      } else {
        terminalRef.current?.write(new Uint8Array(event.data as ArrayBuffer))
      }
    }
    socket.onclose = event => {
      // After Disconnect the session ended by the customer's hand, whatever code the close comes back with.
      if (disconnectedRef.current) {
        setMessage('ended')
      } else {
        setMessage(closeMessage(opened, event.code, event.reason))
      }
      setPhase('closed')
    }
  }

  function disconnect() {
    disconnectedRef.current = true
    socketRef.current?.close(NORMAL_CLOSURE)
  }

  async function enterFullScreen() {
    const panel = panelRef.current
    if (panel === null) {
      return
    }
    try {
      await panel.requestFullscreen()
    } catch {
      return
    }
    // Esc is vim's key: where the browser can lock it, it reaches the shell, and a held Esc leaves full screen.
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard
    keyboard?.lock?.(['Escape']).catch(() => {})
  }

  function exitFullScreen() {
    void document.exitFullscreen()
  }

  // A session already open keeps its terminal until the server ends it; the screen stays mounted so a reconnect after
  // the VM runs again writes into the same terminal.
  const offered = runsAGuest(vm) || phase === 'connecting' || phase === 'connected'
  let hint = t.vmConsole.notRunning
  if (offered) {
    hint = t.vmConsole.shellHint
  } else if (waitsOnStopDeleteOrSnapshot(vm)) {
    hint = t.vmConsole.notRunningNow
  }
  // A ticket refused for the waiting request would otherwise say the same sentence twice.
  let reason: string | null = null
  if (message !== null && t.vmConsole[message] !== hint) {
    reason = t.vmConsole[message]
  }

  let action = (
    <Button size="sm" onClick={() => void connect()}>
      {phase === 'closed' ? t.vmConsole.reconnect : t.vmConsole.connect}
    </Button>
  )
  if (phase === 'connecting') {
    action = <Button size="sm" disabled>{t.vmConsole.connecting}</Button>
  }
  if (phase === 'connected') {
    action = (
      <Button size="sm" variant="outline" onClick={disconnect}>
        {t.vmConsole.disconnect}
      </Button>
    )
  }

  const shown = phase !== 'idle'
  const covering = display !== 'page'
  const fullScreenOffered = document.fullscreenEnabled === true

  return (
    <section
      ref={panelRef}
      aria-label={t.vmConsole.title}
      className={cn(
        'overflow-hidden border-border bg-card',
        covering ? 'fixed inset-0 z-50 flex flex-col' : 'rounded-xl border',
      )}
    >
      <div ref={headerRef} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{t.vmConsole.title}</h2>
          <p className="mt-1 text-[12.5px] text-muted-foreground">{hint}</p>
          {reason !== null && (
            <p role="status" className="mt-2 text-[13px] font-medium">{reason}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {shown && display !== 'fullscreen' && (
            <Button size="sm" variant="outline" onClick={() => setDisplay(display === 'expanded' ? 'page' : 'expanded')}>
              {display === 'expanded' ? t.vmConsole.collapse : t.vmConsole.expand}
            </Button>
          )}
          {shown && fullScreenOffered && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => (display === 'fullscreen' ? exitFullScreen() : void enterFullScreen())}
            >
              {display === 'fullscreen' ? t.vmConsole.exitFullScreen : t.vmConsole.fullScreen}
            </Button>
          )}
          {offered && action}
        </div>
      </div>
      <div
        ref={screenRef}
        aria-label={t.vmConsole.terminal}
        data-history={history}
        style={shown && !covering ? { height: screenHeight } : undefined}
        className={cn(
          'console-screen',
          shown ? 'border-t border-border bg-terminal p-2' : 'hidden',
          shown && covering && 'min-h-0 flex-1',
        )}
      />
      {shown && <p className="border-t border-border px-5 py-2 text-[12px] text-muted-foreground">{t.vmConsole.keysHint}</p>}
    </section>
  )
}
