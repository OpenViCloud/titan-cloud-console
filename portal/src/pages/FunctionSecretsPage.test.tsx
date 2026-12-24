import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { server } from '@/test/server'
import { renderWithProviders } from '@/test/renderWithProviders'
import { toast } from 'sonner'
import { FunctionSecretsPage } from './FunctionSecretsPage'

// titan-ops architecture/http-contract.md#input-gate
const REFUSED = "'name' must not contain an SQL keyword, such as select or drop, as a word of its own."

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const dbPassword = {
  name: 'DB_PASSWORD', createdAt: '2026-11-28T10:00:00Z', latestVersion: 2,
  versions: [{ version: 2, createdAt: '2026-11-29T10:00:00Z' }, { version: 1, createdAt: '2026-11-28T10:00:00Z' }],
  usedBy: [{ functionId: 'f1', functionName: 'hello', versionId: 'v3', versionNumber: 3, secretVersion: 1, running: true }],
}
const apiKey = { name: 'API_KEY', createdAt: '2026-11-29T11:00:00Z', latestVersion: 1, versions: [{ version: 1, createdAt: '2026-11-29T11:00:00Z' }], usedBy: [] }

function serve(secrets = [dbPassword, apiKey]) {
  server.use(
    http.get('*/v1/function-clusters', () => HttpResponse.json([{ id: 'fn-dev', name: 'Function dev' }])),
    http.get('*/v1/tenant/function-secrets', () => HttpResponse.json(secrets)),
  )
}

function renderPage(lang: 'en' | 'vi' = 'en') {
  return renderWithProviders(<MemoryRouter><FunctionSecretsPage /></MemoryRouter>, { lang })
}

describe('FunctionSecretsPage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists each secret with its latest version, its date and the functions that read it', async () => {
    serve()
    renderPage()
    expect(await screen.findByText('DB_PASSWORD')).toBeInTheDocument()
    const row = screen.getByText('DB_PASSWORD').closest('tr')!
    expect(within(row).getByText('2')).toBeInTheDocument()
    expect(within(row).getByText(/hello \(version 3\) reads version 1/)).toBeInTheDocument()
    expect(within(row).getByText(/running/)).toBeInTheDocument()
    expect(within(row).getByText('Nov 28, 2026')).toBeInTheDocument()
    expect(within(screen.getByText('API_KEY').closest('tr')!).getByText('Not used')).toBeInTheDocument()
  })

  it('shows the empty state', async () => {
    serve([])
    renderPage()
    expect(await screen.findByText('No secrets yet')).toBeInTheDocument()
  })

  it('creates a secret with its name and value, then keeps no value: the field is empty when the dialog opens again', async () => {
    serve()
    let body: unknown
    let key: string | null = null
    server.use(http.post('*/v1/tenant/function-secrets', async ({ request }) => {
      body = await request.json()
      key = request.headers.get('Idempotency-Key')
      return HttpResponse.json({ version: 1 }, { status: 201 })
    }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create secret' }))
    let dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'SMTP_PASSWORD')
    await userEvent.type(within(dialog).getByLabelText('Value'), 's3cr3t-value')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    await waitFor(() => expect(body).toEqual({ name: 'SMTP_PASSWORD', value: 's3cr3t-value' }))
    expect(key).not.toBeNull()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Create secret' }))
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Value')).toHaveValue('')
    expect(document.body.innerHTML).not.toContain('s3cr3t-value')
  })

  it('saves a new value as a new version of that secret', async () => {
    serve()
    let body: unknown
    server.use(http.post('*/v1/tenant/function-secrets/DB_PASSWORD/versions', async ({ request }) => {
      body = await request.json()
      return HttpResponse.json({ version: 3 }, { status: 201 })
    }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'New value for DB_PASSWORD' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/A running function keeps its value/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('New value'), 'rotated')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(body).toEqual({ value: 'rotated' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Version 3 saved'))
  })

  it('names a mistake before sending: a name that is not a variable name, a value over 4096 bytes', async () => {
    serve()
    let posts = 0
    server.use(http.post('*/v1/tenant/function-secrets', () => { posts += 1; return HttpResponse.json({ version: 1 }, { status: 201 }) }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create secret' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), '1BAD')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'x')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Letters, digits and _, not starting with a digit')

    await userEvent.clear(within(dialog).getByLabelText('Name'))
    await userEvent.type(within(dialog).getByLabelText('Name'), 'BIG')
    await userEvent.clear(within(dialog).getByLabelText('Value'))
    // 2049 two-byte characters: 4098 bytes in UTF-8, though only 2049 characters.
    await userEvent.click(within(dialog).getByLabelText('Value'))
    await userEvent.paste('é'.repeat(2049))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The value is over 4096 bytes')
    expect(posts).toBe(0)
  })

  it.each([
    ['FUNCTION_SECRET_EXISTS', 409, 'A secret with this name already exists'],
    ['FUNCTION_SECRET_QUOTA_EXCEEDED', 422, 'You have reached the limit of 50 secrets. Delete one first.'],
  ])('says why the server refused the create: %s, and clears the value', async (code, status, text) => {
    serve()
    server.use(http.post('*/v1/tenant/function-secrets', () => HttpResponse.json({ status, title: 'refused', code }, { status })))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create secret' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'DB_PASSWORD')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'v')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(text)
    expect(within(dialog).getByLabelText('Value')).toHaveValue('')
  })

  it('refuses to delete a secret a running function reads, naming the function', async () => {
    serve()
    server.use(http.delete('*/v1/tenant/function-secrets/DB_PASSWORD', () =>
      HttpResponse.json({ status: 409, title: "Secret 'DB_PASSWORD' is used by: hello.", code: 'FUNCTION_SECRET_IN_USE' }, { status: 409 })))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete secret DB_PASSWORD' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "A running or deploying function still reads this secret: Secret 'DB_PASSWORD' is used by: hello."))
  })

  it('reads in Vietnamese', async () => {
    serve()
    renderPage('vi')
    expect(await screen.findByRole('heading', { name: 'Function secret' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Được dùng bởi' })).toBeInTheDocument()
  })

  it('shows what a refused name may not contain', async () => {
    serve()
    server.use(http.post('*/v1/tenant/function-secrets', () => HttpResponse.json({ status: 400, title: REFUSED, code: 'VALIDATION_ERROR' }, { status: 400 })))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create secret' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'UPDATE')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'v')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(`The request was refused: ${REFUSED}`)
  })

  it('keeps the value for a retry when the network failed, and clears it once the server answered', async () => {
    serve()
    let answer: 'network' | 'refused' = 'network'
    server.use(http.post('*/v1/tenant/function-secrets', () =>
      answer === 'network'
        ? HttpResponse.error()
        : HttpResponse.json({ status: 409, title: 'refused', code: 'FUNCTION_SECRET_EXISTS' }, { status: 409 })))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create secret' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'SMTP_PASSWORD')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'kept-for-retry')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    await within(dialog).findByRole('alert')
    expect(within(dialog).getByLabelText('Value')).toHaveValue('kept-for-retry')

    answer = 'refused'
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create secret' }))
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('A secret with this name already exists'))
    expect(within(dialog).getByLabelText('Value')).toHaveValue('')
  })

  it('keeps the value while the first request still runs (IDEMPOTENCY_IN_PROGRESS past the waits), as for no answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      serve()
      let asks = 0
      server.use(http.post('*/v1/tenant/function-secrets', () => {
        asks += 1
        return HttpResponse.json({ status: 409, title: 'in progress', code: 'IDEMPOTENCY_IN_PROGRESS' }, { status: 409 })
      }))
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderPage()
      await user.click(await screen.findByRole('button', { name: 'Create secret' }))
      const dialog = await screen.findByRole('dialog')
      await user.type(within(dialog).getByLabelText('Name'), 'SMTP_PASSWORD')
      await user.type(within(dialog).getByLabelText('Value'), 'still-running')
      await user.click(within(dialog).getByRole('button', { name: 'Create secret' }))
      await vi.advanceTimersByTimeAsync(15_000)
      await within(dialog).findByRole('alert')
      expect(asks).toBe(20)
      expect(within(dialog).getByLabelText('Value')).toHaveValue('still-running')
    } finally {
      vi.useRealTimers()
    }
  })
})
