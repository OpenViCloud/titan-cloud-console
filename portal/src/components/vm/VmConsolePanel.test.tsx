import { useState } from 'react'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/server'
import { renderWithProviders } from '@/test/renderWithProviders'
import { VmConsolePanel } from './VmConsolePanel'

// jsdom draws no canvas, so the terminal is a stand-in that records what the panel wrote to it and lets the test type
// and resize; the websocket is a stand-in the test opens, feeds and closes as the server would.
const xterm = vi.hoisted(() => {
  class FakeTerminal {
    cols = 80
    rows = 24
    options: Record<string, unknown>
    constructor(options: Record<string, unknown> = {}) {
      this.options = options
    }
    private bufferListeners: (() => void)[] = []
    private writeListeners: (() => void)[] = []
    // The active buffer and its lines: as many as the rows until output scrolls off the top.
    buffer = {
      active: { type: 'normal' as 'normal' | 'alternate', length: 24 },
      onBufferChange: (listener: () => void) => {
        this.bufferListeners.push(listener)
        return { dispose() {} }
      },
    }
    onWriteParsed(listener: () => void) {
      this.writeListeners.push(listener)
      return { dispose() {} }
    }
    // Output that leaves `length` lines in the active buffer (100 after a long listing, 24 after clear).
    wrote(length: number) {
      this.buffer.active.length = length
      this.writeListeners.forEach(listener => listener())
    }
    // vim or less starts (the alternate buffer, as long as the rows, longer after a resize back) or quits (back to
    // the normal buffer's lines).
    switchBuffer(type: 'normal' | 'alternate', length: number) {
      this.buffer.active.type = type
      this.buffer.active.length = length
      this.bufferListeners.forEach(listener => listener())
    }
    written: (string | Uint8Array)[] = []
    parent: HTMLElement | null = null
    focused = false
    disposed = false
    private dataListeners: ((data: string) => void)[] = []
    private resizeListeners: ((size: { cols: number; rows: number }) => void)[] = []
    loadAddon() {}
    parentWasShown = false
    open(parent: HTMLElement) {
      this.parent = parent
      this.parentWasShown = !parent.classList.contains('hidden')
    }
    write(data: string | Uint8Array) {
      this.written.push(data)
    }
    focus() {
      this.focused = true
    }
    dispose() {
      this.disposed = true
    }
    onData(listener: (data: string) => void) {
      this.dataListeners.push(listener)
      return { dispose() {} }
    }
    onResize(listener: (size: { cols: number; rows: number }) => void) {
      this.resizeListeners.push(listener)
      return { dispose() {} }
    }
    type(data: string) {
      this.dataListeners.forEach(listener => listener(data))
    }
    resizeTo(cols: number, rows: number) {
      this.cols = cols
      this.rows = rows
      this.resizeListeners.forEach(listener => listener({ cols, rows }))
    }
  }
  const terminals: FakeTerminal[] = []
  const fit = { count: 0 }
  return { FakeTerminal, terminals, fit }
})

vi.mock('@xterm/xterm', () => ({
  Terminal: class extends xterm.FakeTerminal {
    constructor(options: Record<string, unknown>) {
      super(options)
      xterm.terminals.push(this)
    }
  },
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() { xterm.fit.count++ } } }))

// jsdom has no ResizeObserver; this one lets the test say when an observed element changed size.
class FakeResizeObserver {
  static observers: FakeResizeObserver[] = []
  readonly targets: Element[] = []
  private readonly callback: () => void
  constructor(callback: () => void) {
    this.callback = callback
    FakeResizeObserver.observers.push(this)
  }
  observe(target: Element) {
    this.targets.push(target)
  }
  disconnect() {
    this.targets.length = 0
  }
  static resized(target: Element) {
    FakeResizeObserver.observers.filter(observer => observer.targets.includes(target)).forEach(observer => observer.callback())
  }
}

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static sockets: FakeWebSocket[] = []
  readyState = FakeWebSocket.CONNECTING
  binaryType = 'blob'
  sent: (string | Uint8Array)[] = []
  closedBy: number | undefined
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null
  onclose: ((event: { code: number; reason: string }) => void) | null = null

  readonly url: string

  constructor(url: string) {
    this.url = url
    FakeWebSocket.sockets.push(this)
  }
  send(data: string | Uint8Array) {
    this.sent.push(data)
  }
  // The answer to a client close is the server's: a test that needs one calls serverClose.
  close(code?: number) {
    this.closedBy = code ?? 1005
    this.readyState = FakeWebSocket.CLOSING
  }
  open() {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }
  receive(data: string | ArrayBuffer) {
    this.onmessage?.({ data })
  }
  serverClose(code: number, reason: string) {
    if (this.readyState === FakeWebSocket.CLOSED) {
      return
    }
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.({ code, reason })
  }
}

const runningVm = { id: 'vm-1', status: 'Running', requestFailureReason: null }

let tickets: unknown[] = []

// The page re-renders the panel with each VM list refresh; this stands in for a VM whose status the test moves.
function VmWhoseStatusChanges() {
  const [status, setStatus] = useState('Running')
  return (
    <>
      <button type="button" onClick={() => setStatus('Stopping')}>VM stopping</button>
      <button type="button" onClick={() => setStatus('Stopped')}>VM stops</button>
      <button type="button" onClick={() => setStatus('Running')}>VM runs</button>
      <VmConsolePanel vm={{ ...runningVm, status }} />
    </>
  )
}

function acceptTickets() {
  server.use(http.post('*/v1/tenant/vms/vm-1/console-tickets', async ({ request }) => {
    tickets.push(await request.json())
    return new HttpResponse(null, { status: 204 })
  }))
}

async function connect() {
  await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await waitFor(() => expect(FakeWebSocket.sockets).toHaveLength(1))
  return FakeWebSocket.sockets[0]
}

describe('VmConsolePanel', () => {
  beforeEach(() => {
    FakeWebSocket.sockets = []
    xterm.terminals.length = 0
    tickets = []
    xterm.fit.count = 0
    FakeResizeObserver.observers = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('says whose shell it opens, with no password, and waits for Connect: a session counts toward the tenant\'s five', () => {
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    expect(screen.getByRole('heading', { name: 'Console' })).toBeInTheDocument()
    expect(screen.getByText('Opens a shell as the user ubuntu, who can use sudo, through the guest agent in the VM. No password is asked.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled()
    expect(FakeWebSocket.sockets).toHaveLength(0)
  })

  it('gives the server a fresh ticket, then opens the console websocket with that ticket', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const socket = await connect()

    expect(tickets).toHaveLength(1)
    const { ticket } = tickets[0] as { ticket: string }
    expect(ticket).toMatch(/^ovct_[A-Za-z0-9_-]{43}$/)
    expect(socket.url).toBe(`ws://localhost:5299/v1/tenant/vms/vm-1/console?ticket=${ticket}`)
    expect(socket.binaryType).toBe('arraybuffer')
    expect(screen.getByRole('button', { name: 'Connecting…' })).toBeDisabled()
  })

  it('once open: sends the terminal size, shows what the VM writes, and sends keystrokes as bytes', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const socket = await connect()
    const terminal = xterm.terminals[0]
    expect(terminal.parentWasShown).toBe(true)

    act(() => socket.open())
    expect(JSON.parse(socket.sent[0] as string)).toEqual({ type: 'resize', cols: 80, rows: 24 })
    expect(terminal.focused).toBe(true)
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument()

    act(() => socket.receive(new TextEncoder().encode('Ubuntu 24.04 LTS\r\nlogin: ').buffer))
    expect(new TextDecoder().decode(terminal.written[0] as Uint8Array)).toBe('Ubuntu 24.04 LTS\r\nlogin: ')

    act(() => terminal.type('ubuntu\r'))
    const keystrokes = socket.sent[1]
    expect(ArrayBuffer.isView(keystrokes)).toBe(true) // a binary frame; a string would go as a text frame
    expect(new TextDecoder().decode(keystrokes as Uint8Array)).toBe('ubuntu\r')

    act(() => terminal.resizeTo(132, 43))
    expect(JSON.parse(socket.sent[2] as string)).toEqual({ type: 'resize', cols: 132, rows: 43 })
  })

  it('says why the server closed the console, keeps the terminal, and offers Reconnect', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const socket = await connect()
    act(() => socket.open())

    act(() => socket.serverClose(4422, 'VM_AGENT_NOT_READY'))

    expect(screen.getByText('The VM is still starting, or its guest agent is not running. Try again in a minute.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
    expect(xterm.terminals[0].disposed).toBe(false)
  })

  it('reconnects with a new ticket into the same terminal', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const first = await connect()
    act(() => first.open())
    act(() => first.serverClose(1000, 'idle'))
    expect(screen.getByText('The session closed after 30 minutes without activity.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await waitFor(() => expect(FakeWebSocket.sockets).toHaveLength(2))

    const [firstTicket, secondTicket] = tickets as { ticket: string }[]
    expect(secondTicket.ticket).not.toBe(firstTicket.ticket)
    expect(xterm.terminals).toHaveLength(1)
  })

  it('Disconnect closes the websocket and says the session ended', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const socket = await connect()
    act(() => socket.open())

    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(socket.closedBy).toBe(1000)
    // The close that comes back need not be a clean 1000 once a proxy sits between: it still reads as ended.
    act(() => socket.serverClose(1005, ''))

    expect(screen.getByText('The session ended.')).toBeInTheDocument()
  })

  it('says the session could not open when the websocket closes before it opened', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const socket = await connect()

    act(() => socket.serverClose(1006, ''))

    expect(screen.getByText('The session could not open. Connect again.')).toBeInTheDocument()
  })

  it('says the session limit when the server refuses the ticket, and opens no websocket', async () => {
    server.use(http.post('*/v1/tenant/vms/vm-1/console-tickets', () =>
      HttpResponse.json({ code: 'VM_SESSION_LIMIT_REACHED', status: 422 }, { status: 422 })))
    renderWithProviders(<VmConsolePanel vm={runningVm} />)

    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))

    await waitFor(() => expect(
      screen.getByText('Your account already has 5 SSH or console sessions open. Close one, then connect again.'),
    ).toBeInTheDocument())
    expect(FakeWebSocket.sockets).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled()
  })

  it('closes the websocket and the terminal when the tab closes', async () => {
    acceptTickets()
    const { unmount } = renderWithProviders(<VmConsolePanel vm={runningVm} />)
    const socket = await connect()
    act(() => socket.open())

    unmount()

    expect(socket.closedBy).toBe(1000)
    expect(xterm.terminals[0].disposed).toBe(true)
  })

  it('after the VM stops and runs again, reconnects into the terminal the last session wrote to', async () => {
    acceptTickets()
    renderWithProviders(<VmWhoseStatusChanges />)
    const first = await connect()
    act(() => first.open())
    act(() => first.serverClose(1000, 'the session ended'))

    await userEvent.click(screen.getByRole('button', { name: 'VM stops' }))
    expect(screen.getByText('The console opens while the VM is running.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'VM runs' }))
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await waitFor(() => expect(FakeWebSocket.sockets).toHaveLength(2))
    expect(xterm.terminals).toHaveLength(1)
    expect(screen.getByLabelText('VM console terminal')).toBe(xterm.terminals[0].parent)
  })

  it('opens no websocket when the tab closes while the ticket is still on its way', async () => {
    let answer: () => void = () => {}
    server.use(http.post('*/v1/tenant/vms/vm-1/console-tickets', () =>
      new Promise<Response>(resolve => {
        answer = () => resolve(new HttpResponse(null, { status: 204 }))
      })))
    const { unmount } = renderWithProviders(<VmConsolePanel vm={runningVm} />)
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Connecting…' })).toBeDisabled())

    unmount()
    answer()
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(FakeWebSocket.sockets).toHaveLength(0)
  })

  it('offers no console while the VM does not run', () => {
    renderWithProviders(<VmConsolePanel vm={{ ...runningVm, status: 'Stopped' }} />)
    expect(screen.getByText('The console opens while the VM is running.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  // A stop, delete or snapshot that waits still has the instance running: "opens while the VM is running" would mislead.
  it.each(['Stopping', 'Deleting', 'Snapshotting'])('says a waiting request keeps the console closed while the VM is %s', status => {
    renderWithProviders(<VmConsolePanel vm={{ ...runningVm, status }} />)
    expect(screen.getByText('The console opens only while the VM runs with no stop, delete or snapshot waiting. Try again then.')).toBeInTheDocument()
    expect(screen.queryByText('The console opens while the VM is running.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says a waiting request once, when the ticket was refused for it too', async () => {
    server.use(http.post('*/v1/tenant/vms/vm-1/console-tickets', () =>
      HttpResponse.json({ code: 'VM_INVALID_STATUS', status: 422 }, { status: 422 })))
    renderWithProviders(<VmWhoseStatusChanges />)
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    const refusal = 'The console opens only while the VM runs with no stop, delete or snapshot waiting. Try again then.'
    await waitFor(() => expect(screen.getByText(refusal)).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'VM stopping' }))

    expect(screen.getAllByText(refusal)).toHaveLength(1)
  })

  it('speaks Vietnamese', async () => {
    acceptTickets()
    renderWithProviders(<VmConsolePanel vm={runningVm} />, { lang: 'vi' })
    expect(screen.getByRole('heading', { name: 'Console' })).toBeInTheDocument()
    expect(screen.getByText('Mở shell của user ubuntu (dùng được sudo) qua guest agent trong VM. Không hỏi mật khẩu.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Kết nối' }))
    await waitFor(() => expect(FakeWebSocket.sockets).toHaveLength(1))
    const socket = FakeWebSocket.sockets[0]
    act(() => socket.open())
    act(() => socket.serverClose(4422, 'VM_AGENT_NOT_READY'))
    expect(screen.getByText('VM còn đang khởi động, hoặc guest agent trong VM không chạy. Hãy thử lại sau một phút.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kết nối lại' })).toBeInTheDocument()
  })
  describe('the terminal fits the window', () => {
    const HINT = 'Paste with Ctrl+Shift+V (Cmd+V on a Mac); Ctrl+V goes to the shell. The mouse wheel scrolls back through the output, and moves up and down in vim or less.'

    async function openSession() {
      acceptTickets()
      renderWithProviders(<VmConsolePanel vm={runningVm} />)
      const socket = await connect()
      act(() => socket.open())
      return { socket, terminal: xterm.terminals[0], screenBox: screen.getByLabelText('VM console terminal') }
    }

    // jsdom lays nothing out: the terminal box starts boxTop down the page and the panel goes on 40px below it.
    let boxTop = 300
    function layOut() {
      boxTop = 300
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const box = document.querySelector('[aria-label="VM console terminal"]') as HTMLElement | null
        const height = Number.parseFloat(box?.style.height ?? '') || 0
        if (this === box) {
          return DOMRect.fromRect({ x: 0, y: boxTop, width: 800, height })
        }
        if (this.tagName === 'SECTION') {
          return DOMRect.fromRect({ x: 0, y: 200, width: 800, height: boxTop - 200 + height + 40 })
        }
        return DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })
      })
    }

    function setWindowHeight(height: number) {
      vi.stubGlobal('innerHeight', height)
      act(() => window.dispatchEvent(new Event('resize')))
    }

    it('reaches down to the bottom of the window, and keeps 480px on a short window', async () => {
      layOut()
      vi.stubGlobal('innerHeight', 1000)
      const { screenBox } = await openSession()

      await waitFor(() => expect(screenBox.style.height).toBe('660px'))

      setWindowHeight(700)
      expect(screenBox.style.height).toBe('480px')

      setWindowHeight(1200)
      expect(screenBox.style.height).toBe('860px')
    })

    it('measures again when the panel\'s header grows, as with a reason line', async () => {
      layOut()
      vi.stubGlobal('innerHeight', 1000)
      const { screenBox } = await openSession()
      await waitFor(() => expect(screenBox.style.height).toBe('660px'))

      boxTop = 340
      const header = screen.getByRole('heading', { name: 'Console' }).parentElement?.parentElement as Element
      act(() => FakeResizeObserver.resized(header))

      expect(screenBox.style.height).toBe('620px')
    })

    it('fits the terminal to its box each time the box changes size', async () => {
      const { screenBox } = await openSession()
      const before = xterm.fit.count

      act(() => FakeResizeObserver.resized(screenBox))

      expect(xterm.fit.count).toBe(before + 1)
    })

    it('Expand covers the window and leaves Esc to the shell; Collapse brings it back', async () => {
      const { socket, terminal } = await openSession()
      const panel = screen.getByRole('region', { name: 'Console' })

      await userEvent.click(screen.getByRole('button', { name: 'Expand' }))
      expect(panel).toHaveClass('fixed', 'inset-0')

      act(() => terminal.type('\x1b'))
      expect(new TextDecoder().decode(socket.sent.at(-1) as Uint8Array)).toBe('\x1b')
      expect(panel).toHaveClass('fixed')

      await userEvent.click(screen.getByRole('button', { name: 'Collapse' }))
      expect(panel).not.toHaveClass('fixed')
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument()
    })

    describe('full screen', () => {
      let fullscreenElement: Element | null = null

      beforeEach(() => {
        fullscreenElement = null
        Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true })
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement })
        const enter = (element: HTMLElement) => {
          fullscreenElement = element
          document.dispatchEvent(new Event('fullscreenchange'))
          return Promise.resolve()
        }
        HTMLElement.prototype.requestFullscreen = vi.fn(function (this: HTMLElement) {
          return enter(this)
        })
        document.exitFullscreen = vi.fn(() => {
          fullscreenElement = null
          document.dispatchEvent(new Event('fullscreenchange'))
          return Promise.resolve()
        })
      })
      afterEach(() => {
        Reflect.deleteProperty(document, 'fullscreenEnabled')
        Reflect.deleteProperty(document, 'fullscreenElement')
        Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen')
        Reflect.deleteProperty(document, 'exitFullscreen')
        Reflect.deleteProperty(navigator, 'keyboard')
      })

      it('takes the whole screen with the console, keeps Esc for the shell where the browser can, and follows the browser out', async () => {
        const lock = vi.fn(() => Promise.resolve())
        Object.defineProperty(navigator, 'keyboard', { configurable: true, value: { lock, unlock: vi.fn() } })
        await openSession()
        const panel = screen.getByRole('region', { name: 'Console' })

        await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))

        expect(fullscreenElement).toBe(panel)
        await waitFor(() => expect(lock).toHaveBeenCalledWith(['Escape']))
        expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeInTheDocument()

        // The browser leaves full screen by itself (Esc, or a held Esc under a keyboard lock): the panel goes back to its place.
        fullscreenElement = null
        act(() => document.dispatchEvent(new Event('fullscreenchange')))
        expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
        expect(panel).not.toHaveClass('fixed')
      })

      it('Exit full screen leaves it; a browser without keyboard lock still enters', async () => {
        await openSession()

        await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))
        expect(fullscreenElement).not.toBeNull()

        await userEvent.click(screen.getByRole('button', { name: 'Exit full screen' }))
        expect(document.exitFullscreen).toHaveBeenCalled()
        expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument()
      })
    })

    it('offers no full screen when the browser does not allow it', async () => {
      await openSession()
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Full screen' })).not.toBeInTheDocument()
    })

    it('keeps 5000 lines of history, and tells the page whether there is any to scroll', async () => {
      const { terminal, screenBox } = await openSession()
      expect(terminal.options.scrollback).toBe(5000)
      expect(screenBox.dataset.history).toBe('none')

      act(() => terminal.wrote(100))
      expect(screenBox.dataset.history).toBe('scrolls')

      // vim or less: the alternate screen keeps no history.
      act(() => terminal.switchBuffer('alternate', 24))
      expect(screenBox.dataset.history).toBe('none')
      act(() => terminal.switchBuffer('normal', 100))
      expect(screenBox.dataset.history).toBe('scrolls')

      // clear drops the history; xterm leaves its scrollbar in the faded state it was in.
      act(() => terminal.wrote(24))
      expect(screenBox.dataset.history).toBe('none')
    })

    it('counts the rows the terminal has now, after a resize', async () => {
      const { terminal, screenBox } = await openSession()
      act(() => terminal.wrote(40))
      expect(screenBox.dataset.history).toBe('scrolls')

      act(() => terminal.resizeTo(120, 40))
      expect(screenBox.dataset.history).toBe('none')
    })

    it('shows no history on the alternate screen, even when it holds a line more than the rows', async () => {
      const { terminal, screenBox } = await openSession()
      act(() => terminal.wrote(200))
      act(() => terminal.resizeTo(149, 43))
      act(() => terminal.resizeTo(149, 24))
      expect(screenBox.dataset.history).toBe('scrolls')

      // xterm 6 can leave the alternate buffer longer than the rows after a resize up and back (here one line).
      act(() => terminal.switchBuffer('alternate', 25))
      expect(screenBox.dataset.history).toBe('none')
      act(() => terminal.wrote(25))
      expect(screenBox.dataset.history).toBe('none')
    })

    it('says how to paste and scroll under the terminal, only once it shows', async () => {
      acceptTickets()
      renderWithProviders(<VmConsolePanel vm={runningVm} />)
      expect(screen.queryByText(HINT)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Expand' })).not.toBeInTheDocument()

      const socket = await connect()
      act(() => socket.open())
      expect(screen.getByText(HINT)).toBeInTheDocument()
    })

    it('says it in Vietnamese', async () => {
      acceptTickets()
      renderWithProviders(<VmConsolePanel vm={runningVm} />, { lang: 'vi' })
      await userEvent.click(screen.getByRole('button', { name: 'Kết nối' }))
      await waitFor(() => expect(FakeWebSocket.sockets).toHaveLength(1))
      act(() => FakeWebSocket.sockets[0].open())

      expect(screen.getByText('Dán bằng Ctrl+Shift+V (Cmd+V trên Mac); Ctrl+V được gửi vào shell. Lăn chuột để xem lại output phía trên; trong vim hay less, lăn chuột để đi lên xuống.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Phóng to' })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Phóng to' }))
      expect(screen.getByRole('button', { name: 'Thu nhỏ' })).toBeInTheDocument()
    })
  })
})
