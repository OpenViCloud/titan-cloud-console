import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { server } from '@/test/server'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { renderWithProviders } from '@/test/renderWithProviders'
import { FunctionDetailPage } from './FunctionDetailPage'
import type { CloudFunction } from '@/hooks/useFunctions'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const hello: CloudFunction = {
  id: 'f1', name: 'hello', clusterId: 'fn-dev', status: 'Active', url: 'http://fnabc.fn.localhost',
  runningVersionId: 'v2', deployingVersionId: null, requestFailureReason: null, requestFailedAt: null,
  createdAt: '2026-11-29T08:00:00Z',
}
const v2 = {
  id: 'v2', number: 2, runtime: 'python3.15', handler: 'main.handler', memoryMiB: 512, timeoutSeconds: 60, cronTimeoutSeconds: 120,
  minInstances: 2, maxInstances: 5, codeSha256: 'ab', codeBytes: 100, env: { LOG_LEVEL: 'info' }, secrets: { DB_PASSWORD: { secret: 'db-password', version: 3 } },
  schedule: '*/5 * * * *', createdAt: '2026-11-29T09:00:00Z',
}
const v1 = { ...v2, id: 'v1', number: 1, memoryMiB: 128, cronTimeoutSeconds: 60, minInstances: 0, maxInstances: 10, env: {}, secrets: {}, schedule: null, createdAt: '2026-11-29T08:30:00Z' }

function serve(fn = hello) {
  server.use(
    http.get('*/v1/function-clusters', () => HttpResponse.json([{ id: 'fn-dev', name: 'Function dev' }])),
    http.get('*/v1/tenant/functions', () => HttpResponse.json([fn])),
    http.get('*/v1/tenant/functions/f1/versions', () => HttpResponse.json([v2, v1])),
  )
}

function renderPage(lang: 'en' | 'vi' = 'en') {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/functions/f1']}>
      <Routes><Route path="/functions/:functionId" element={<FunctionDetailPage />} /></Routes>
    </MemoryRouter>,
    { lang },
  )
}

describe('FunctionDetailPage', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows the URL, the location and the running version by its number', async () => {
    serve()
    renderPage()
    const details = await screen.findByRole('region', { name: 'Details' })
    await waitFor(() => expect(within(details).getByText('Version 2')).toBeInTheDocument())
    expect(within(details).getByText('Function dev')).toBeInTheDocument()
    expect(within(details).getByText('http://fnabc.fn.localhost')).toBeInTheDocument()
    expect(within(details).getByText('None')).toBeInTheDocument()
  })

  it('says under the URL that it is for testing and why cookies should not sign users in on it', async () => {
    serve()
    renderPage()
    await screen.findByRole('link', { name: 'http://fnabc.fn.localhost' })
    expect(screen.getByText('For testing. Other functions share this domain, so do not use cookies on it to sign users in.')).toBeInTheDocument()
  })

  it('says the URL is for testing in Vietnamese', async () => {
    serve()
    renderPage('vi')
    await screen.findByRole('link', { name: 'http://fnabc.fn.localhost' })
    expect(screen.getByText('Dùng để thử. Function khác dùng chung domain này, nên đừng dùng cookie để đăng nhập trên nó.')).toBeInTheDocument()
  })

  it('says nothing about testing while the function has no URL', async () => {
    serve({ ...hello, url: null })
    renderPage()
    await screen.findByRole('region', { name: 'Details' })
    expect(screen.getByText('No URL yet')).toBeInTheDocument()
    expect(screen.queryByText(/For testing/)).not.toBeInTheDocument()
  })

  it('shows why the last deploy failed while nothing waits', async () => {
    serve({ ...hello, status: 'Inactive', runningVersionId: null, requestFailureReason: 'The function did not become ready.' })
    renderPage()
    expect(await screen.findByText('The function did not become ready.')).toBeInTheDocument()
  })

  it('lists the kept versions newest first, with variables verbatim and secrets by name and number, never a value', async () => {
    serve()
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Versions' }))
    const newest = await screen.findByTestId('version-2')
    expect(within(newest).getByText('Running')).toBeInTheDocument()
    expect(within(newest).getByText('LOG_LEVEL=info')).toBeInTheDocument()
    expect(within(newest).getByText('DB_PASSWORD ← db-password, version 3')).toBeInTheDocument()
    expect(within(newest).getByText('*/5 * * * *')).toBeInTheDocument()
    expect(within(screen.getByTestId('version-1')).getByText('No schedule')).toBeInTheDocument()
    const order = screen.getAllByTestId(/^version-/).map(el => el.getAttribute('data-testid'))
    expect(order).toEqual(['version-2', 'version-1'])
  })

  it('shows the instances each version keeps and lets run, minimum first, one version to the next', async () => {
    serve()
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Versions' }))
    const newest = await screen.findByTestId('version-2')
    expect(within(newest).getByText(/512 MiB · 60 s timeout · 120 s run timeout · instances min 2 · max 5/)).toBeInTheDocument()
    // A version with no schedule has no runs to give a timeout.
    expect(within(screen.getByTestId('version-1')).getByText(/60 s timeout · instances min 0 · max 10/)).toBeInTheDocument()
    expect(within(newest).queryByText(/instances min 5 · max 2/)).not.toBeInTheDocument()
  })

  it('reads the instances of a version in Vietnamese', async () => {
    serve()
    renderPage('vi')
    await userEvent.click(await screen.findByRole('tab', { name: 'Phiên bản' }))
    expect(within(await screen.findByTestId('version-2')).getByText(/instance tối thiểu 2 · tối đa 5/)).toBeInTheDocument()
    expect(within(screen.getByTestId('version-1')).getByText(/instance tối thiểu 0 · tối đa 10/)).toBeInTheDocument()
  })

  it('deploys an older version to go back to it, and offers no deploy of the running one', async () => {
    serve()
    let body: unknown
    server.use(http.post('*/v1/tenant/functions/f1/deploy', async ({ request }) => {
      body = await request.json()
      return new HttpResponse(null, { status: 202 })
    }))
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Versions' }))
    await screen.findByTestId('version-2')
    expect(screen.queryByRole('button', { name: 'Deploy version 2' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Deploy version 1' }))
    await waitFor(() => expect(body).toEqual({ versionId: 'v1' }))
  })

  it('offers no deploy while a deploy waits', async () => {
    serve({ ...hello, status: 'Deploying', deployingVersionId: 'v1' })
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Versions' }))
    expect(within(await screen.findByTestId('version-1')).getByText('Deploying')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Deploy version/ })).not.toBeInTheDocument()
  })

  it('shows the log lines newest first with their time, stream and version, and asks again for another range', async () => {
    serve()
    const asked: { since: string | null; limit: string | null }[] = []
    server.use(http.get('*/v1/tenant/functions/f1/logs', ({ request }) => {
      const url = new URL(request.url)
      asked.push({ since: url.searchParams.get('since'), limit: url.searchParams.get('limit') })
      return HttpResponse.json([
        { time: '2026-11-29T09:10:02Z', versionId: 'v2', stream: 'stderr', message: 'Traceback (most recent call last)' },
        { time: '2026-11-29T09:10:01Z', versionId: 'v1', stream: 'stdout', message: 'hello from version 1' },
      ])
    }))
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Logs' }))
    expect(await screen.findByText('Traceback (most recent call last)')).toBeInTheDocument()
    expect(screen.getByText('2 lines, newest first')).toBeInTheDocument()
    const rows = screen.getAllByRole('row').slice(1)
    expect(within(rows[0]).getByText('stderr')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Version 2')).toBeInTheDocument()
    expect(within(rows[1]).getByText('hello from version 1')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Version 1')).toBeInTheDocument()
    const hourAgo = Date.now() - 60 * 60 * 1000
    expect(Math.abs(Date.parse(asked[0].since!) - hourAgo)).toBeLessThan(60 * 1000)
    expect(asked[0].limit).toBe('500')

    await userEvent.selectOptions(screen.getByLabelText('Time range'), 'Last 7 days')
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(Math.abs(Date.parse(asked[1].since!) - (Date.now() - 7 * 24 * 60 * 60 * 1000))).toBeLessThan(60 * 1000)
  })

  it('says the logs are unavailable when the store is down, and the other tabs still work', async () => {
    serve()
    server.use(http.get('*/v1/tenant/functions/f1/logs', () =>
      HttpResponse.json({ status: 503, title: 'down', code: 'FUNCTION_LOGS_UNAVAILABLE' }, { status: 503 })))
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Logs' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Logs are not available right now. The other tabs still work.')
    await userEvent.click(screen.getByRole('tab', { name: 'Versions' }))
    expect(await screen.findByTestId('version-2')).toBeInTheDocument()
  })

  it('says the function does not exist when it is not listed', async () => {
    server.use(http.get('*/v1/tenant/functions', () => HttpResponse.json([])))
    renderPage()
    expect(await screen.findByText('This function does not exist or was deleted.')).toBeInTheDocument()
  })

  it('reads in Vietnamese', async () => {
    serve()
    renderPage('vi')
    expect(await screen.findByRole('tab', { name: 'Phiên bản' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tải lên phiên bản mới' })).toBeInTheDocument()
  })

  it('uploads a new version from the latest one, each secret at latest, then deploys it', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([
        { name: 'db-password', createdAt: '2026-11-28T10:00:00Z', latestVersion: 4, versions: [{ version: 4, createdAt: '2026-11-29T10:00:00Z' }], usedBy: [] },
      ])),
      http.post('*/v1/tenant/functions/f1/versions', () => HttpResponse.json({ versionId: 'v3' }, { status: 201 })),
    )
    let deployed: unknown
    server.use(http.post('*/v1/tenant/functions/f1/deploy', async ({ request }) => {
      deployed = await request.json()
      return new HttpResponse(null, { status: 202 })
    }))
    const post = vi.spyOn(api, 'post')
    renderPage()
    await screen.findByRole('region', { name: 'Details' })
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Details' })).getByText('Version 2')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Upload new version' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Upload a new version' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Handler')).toHaveValue('main.handler')
    expect(within(dialog).getByLabelText('Memory')).toHaveValue('512')
    expect(within(dialog).getByLabelText('Minimum instances')).toHaveValue(2)
    expect(within(dialog).getByLabelText('Maximum instances')).toHaveValue(5)
    expect(within(dialog).getByLabelText('Value of variable 1')).toHaveValue('info')
    expect(within(dialog).getByLabelText('Version of secret 1')).toHaveValue('latest')
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Upload a new zip' }))
    await userEvent.upload(within(dialog).getByLabelText('Code (zip)'), new File([new Uint8Array(5)], 'v3.zip', { type: 'application/zip' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload and deploy' }))

    await waitFor(() => expect(deployed).toEqual({ versionId: 'v3' }))
    const form = post.mock.calls.find(([url]) => url === '/v1/tenant/functions/f1/versions')![1] as FormData
    const config = await new Promise<string>(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.readAsText(form.get('config') as Blob)
    })
    expect(JSON.parse(config)).toEqual({
      runtime: 'python3.15', handler: 'main.handler', memoryMiB: 512, timeoutSeconds: 60, cronTimeoutSeconds: 120, minInstances: 2, maxInstances: 5,
      env: { LOG_LEVEL: 'info' }, secrets: { DB_PASSWORD: { secret: 'db-password', version: 'latest' } }, schedule: '*/5 * * * *',
    })
  })

  async function readConfig(form: FormData): Promise<Record<string, unknown>> {
    const text = await new Promise<string>(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.readAsText(form.get('config') as Blob)
    })
    return JSON.parse(text)
  }

  async function openTheVersionDialog(lang: 'en' | 'vi' = 'en') {
    renderPage(lang)
    await screen.findByRole('region', { name: lang === 'en' ? 'Details' : 'Chi tiết' })
    await waitFor(() => expect(screen.getByRole('button', { name: lang === 'en' ? 'Upload new version' : 'Tải lên phiên bản mới' })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: lang === 'en' ? 'Upload new version' : 'Tải lên phiên bản mới' }))
    return screen.findByRole('dialog')
  }

  it('keeps the code of the latest version by default: no zip is asked for or sent, the request names the version, then it deploys', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () => HttpResponse.json({ versionId: 'v3' }, { status: 201 })),
    )
    let deployed: unknown
    server.use(http.post('*/v1/tenant/functions/f1/deploy', async ({ request }) => {
      deployed = await request.json()
      return new HttpResponse(null, { status: 202 })
    }))
    const post = vi.spyOn(api, 'post')
    const dialog = await openTheVersionDialog()

    expect(within(dialog).getByRole('radio', { name: 'Keep the code of version 2' })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: 'Upload a new zip' })).not.toBeChecked()
    expect(within(dialog).queryByLabelText('Code (zip)')).not.toBeInTheDocument()
    await userEvent.clear(within(dialog).getByLabelText('Value of variable 1'))
    await userEvent.type(within(dialog).getByLabelText('Value of variable 1'), 'debug')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    await waitFor(() => expect(deployed).toEqual({ versionId: 'v3' }))
    const form = post.mock.calls.find(([url]) => url === '/v1/tenant/functions/f1/versions')![1] as FormData
    expect(form.get('code')).toBeNull()
    expect(await readConfig(form)).toEqual({
      runtime: 'python3.15', handler: 'main.handler', memoryMiB: 512, timeoutSeconds: 60, cronTimeoutSeconds: 120, minInstances: 2, maxInstances: 5,
      env: { LOG_LEVEL: 'debug' }, secrets: { DB_PASSWORD: { secret: 'db-password', version: 'latest' } }, schedule: '*/5 * * * *',
      fromVersionId: 'v2',
    })
  })

  it('sends the minimum and maximum instances the form was edited to, with the kept code', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () => HttpResponse.json({ versionId: 'v3' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f1/deploy', () => new HttpResponse(null, { status: 202 })),
    )
    const post = vi.spyOn(api, 'post')
    const dialog = await openTheVersionDialog()

    const min = within(dialog).getByLabelText('Minimum instances')
    const max = within(dialog).getByLabelText('Maximum instances')
    expect(min).toHaveAttribute('min', '0')
    expect(min).toHaveAttribute('max', '9')
    expect(max).toHaveAttribute('min', '1')
    expect(max).toHaveAttribute('max', '10')
    expect(within(dialog).getByText(/The minimums of all your functions together are at most 10/)).toBeInTheDocument()
    expect(within(dialog).getByText(/billed like any running instance/)).toBeInTheDocument()
    await userEvent.clear(min)
    await userEvent.type(min, '1')
    await userEvent.clear(max)
    await userEvent.type(max, '4')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    await waitFor(() => expect(post.mock.calls.some(([url]) => url === '/v1/tenant/functions/f1/deploy')).toBe(true))
    const form = post.mock.calls.find(([url]) => url === '/v1/tenant/functions/f1/versions')![1] as FormData
    expect(await readConfig(form)).toMatchObject({ minInstances: 1, maxInstances: 4, fromVersionId: 'v2' })
  })

  it('names an invalid pair of instances and sends no request: a minimum not below the maximum, out of range', async () => {
    serve()
    server.use(http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])))
    const post = vi.spyOn(api, 'post')
    const dialog = await openTheVersionDialog()
    const problem = 'Minimum instances is 0 to 9, maximum instances is 1 to 10, and the minimum must be below the maximum'

    const min = within(dialog).getByLabelText('Minimum instances')
    const max = within(dialog).getByLabelText('Maximum instances')
    await userEvent.clear(max)
    await userEvent.type(max, '2')
    await userEvent.clear(min)
    await userEvent.type(min, '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(problem)

    await userEvent.clear(min)
    await userEvent.type(min, '0')
    await userEvent.clear(max)
    await userEvent.type(max, '11')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(problem)
    expect(post).not.toHaveBeenCalled()
  })

  it('says, when the upload is refused for the instances kept running, the sentence the server gave', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () => HttpResponse.json({
        status: 422, title: "The tenant's functions would keep 11 instances running; the most is 10.", code: 'FUNCTION_INSTANCE_QUOTA_EXCEEDED',
      }, { status: 422 })),
    )
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Too many instances kept running across your functions: The tenant's functions would keep 11 instances running; the most is 10.",
    )
  })

  it('says, when the deploy is refused for the instances kept running, that the version was made, and the server sentence', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () => HttpResponse.json({ versionId: 'v3' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f1/deploy', () => HttpResponse.json({
        status: 422, title: "The tenant's functions would keep 12 instances running; the most is 10.", code: 'FUNCTION_INSTANCE_QUOTA_EXCEEDED',
      }, { status: 422 })),
    )
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The version was made, but its deploy did not start.')
    expect(alert).toHaveTextContent("Too many instances kept running across your functions: The tenant's functions would keep 12 instances running; the most is 10.")
  })

  it('says, when deploying an older version is refused for the instances kept running, the server sentence', async () => {
    serve()
    server.use(http.post('*/v1/tenant/functions/f1/deploy', () => HttpResponse.json({
      status: 422, title: "The tenant's functions would keep 13 instances running; the most is 10.", code: 'FUNCTION_INSTANCE_QUOTA_EXCEEDED',
    }, { status: 422 })))
    renderPage()
    await userEvent.click(await screen.findByRole('tab', { name: 'Versions' }))
    await screen.findByTestId('version-1')
    await userEvent.click(screen.getByRole('button', { name: 'Deploy version 1' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "Too many instances kept running across your functions: The tenant's functions would keep 13 instances running; the most is 10.",
    ))
  })

  it('asks for a zip, and sends it as before, once a new zip is chosen', async () => {
    serve()
    server.use(http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])))
    const post = vi.spyOn(api, 'post')
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('radio', { name: 'Upload a new zip' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload and deploy' }))

    expect(await within(dialog).findByText('Select a zip file')).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Keep the code of version 2' }))
    expect(within(dialog).queryByText('Select a zip file')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Create version and deploy' })).toBeInTheDocument()
  })

  it('says the version whose code it kept is gone, keeps the form as it was, and moves to the zip', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () =>
        HttpResponse.json({ status: 404, title: 'Function version not found.', code: 'FUNCTION_VERSION_NOT_FOUND' }, { status: 404 })),
    )
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The version whose code you chose is no longer kept. Upload a zip instead.')
    expect(within(dialog).getByRole('radio', { name: 'Upload a new zip' })).toBeChecked()
    expect(within(dialog).getByLabelText('Memory')).toHaveValue('512')
    expect(within(dialog).getByLabelText('Value of variable 1')).toHaveValue('info')
  })

  it('says, in keep mode, that the code of that version could not be handled, and keeps the choice of code', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () =>
        HttpResponse.json({ status: 503, title: 'The zip of version 2 is gone.', code: 'FUNCTION_ARTIFACT_UNAVAILABLE' }, { status: 503 })),
    )
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The code of that version could not be handled right now. Please try again.')
    expect(within(dialog).getByRole('radio', { name: 'Keep the code of version 2' })).toBeChecked()
  })

  it('says, in keep mode, that the code of that version does not fit, not that a zip was refused', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () =>
        HttpResponse.json({ status: 422, title: 'The zip has no bootstrap.', code: 'FUNCTION_CODE_INVALID' }, { status: 422 })),
    )
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The code of that version does not fit this runtime or handler: The zip has no bootstrap.')
    expect(alert).not.toHaveTextContent('The zip was refused')
  })

  it('says, in keep mode, that the version was made but its deploy did not start, not that it was uploaded', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/versions', () => HttpResponse.json({ versionId: 'v3' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f1/deploy', () => HttpResponse.json({ status: 409, title: 'Busy.', code: 'INVALID_STATUS' }, { status: 409 })),
    )
    const dialog = await openTheVersionDialog()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create version and deploy' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The version was made, but its deploy did not start. Submit again to deploy it.')
    expect(alert).not.toHaveTextContent('uploaded')
  })

  it('reads the choice of code in Vietnamese', async () => {
    serve()
    server.use(http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])))
    const dialog = await openTheVersionDialog('vi')

    expect(within(dialog).getByRole('radio', { name: 'Giữ code của phiên bản 2' })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: 'Tải lên zip mới' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Tạo phiên bản và deploy' })).toBeInTheDocument()
  })

  it('reads the instance inputs and their hint in Vietnamese, filled from the version', async () => {
    serve()
    server.use(http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([])))
    const dialog = await openTheVersionDialog('vi')

    expect(within(dialog).getByLabelText('Số instance tối thiểu')).toHaveValue(2)
    expect(within(dialog).getByLabelText('Số instance tối đa')).toHaveValue(5)
    expect(within(dialog).getByText(/Số instance tối thiểu của tất cả function của bạn cộng lại không quá 10/)).toBeInTheDocument()
  })

  it('says the list failed to load, not that the function does not exist', async () => {
    server.use(http.get('*/v1/tenant/functions', () => HttpResponse.json(null, { status: 500 })))
    renderPage()
    expect(await screen.findByText('Failed to load functions. Please refresh the page.')).toBeInTheDocument()
    expect(screen.queryByText('This function does not exist or was deleted.')).not.toBeInTheDocument()
  })
})

describe('FunctionDetailPage, Domains tab', () => {
  afterEach(() => vi.restoreAllMocks())

  const active = {
    id: 'h1', hostname: 'api.example.com', status: 'Active', cnameTarget: 'domains.ovc-run.com',
    requestFailureReason: null, requestFailedAt: null, createdAt: '2026-12-20T08:00:00Z',
  }
  const failed = {
    ...active, id: 'h2', hostname: 'shop.example.org', status: 'Failed',
    requestFailureReason: 'The hostname could not be added on the cluster.', requestFailedAt: '2026-12-21T08:00:00Z', createdAt: '2026-12-21T07:00:00Z',
  }
  const creating = { ...active, id: 'h3', hostname: 'new.example.net', status: 'Creating', createdAt: '2026-12-22T07:00:00Z' }

  async function openDomains(lang: 'en' | 'vi' = 'en') {
    renderPage(lang)
    await userEvent.click(await screen.findByRole('tab', { name: lang === 'en' ? 'Domains' : 'Tên miền' }))
    return screen.findByRole('region', { name: lang === 'en' ? 'Domains' : 'Tên miền' })
  }

  it('lists each hostname with its status, the name to point the CNAME at, and why a failed one failed', async () => {
    serve()
    server.use(http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json([active, failed])))
    const panel = await openDomains()

    const first = await within(panel).findByTestId('hostname-api.example.com')
    expect(within(first).getByText('Active')).toBeInTheDocument()
    expect(within(first).getByText('domains.ovc-run.com')).toBeInTheDocument()
    const second = within(panel).getByTestId('hostname-shop.example.org')
    expect(within(second).getByText('Failed')).toBeInTheDocument()
    expect(within(second).getByText('The hostname could not be added on the cluster.')).toBeInTheDocument()
    const order = within(panel).getAllByTestId(/^hostname-/).map(el => el.getAttribute('data-testid'))
    expect(order).toEqual(['hostname-api.example.com', 'hostname-shop.example.org'])
  })

  it('says the target is not there yet when the server has none', async () => {
    serve()
    server.use(http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json([{ ...active, cnameTarget: null }])))
    const panel = await openDomains()
    expect(within(await within(panel).findByTestId('hostname-api.example.com')).getByText('Not available yet')).toBeInTheDocument()
  })

  it('says there is no hostname yet', async () => {
    serve()
    server.use(http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json([])))
    const panel = await openDomains()
    expect(await within(panel).findByText('No hostname yet')).toBeInTheDocument()
  })

  it('adds a hostname with an idempotency key, and the new one shows in the list', async () => {
    serve()
    let listed = [active]
    let sent: { key: string | null; body: unknown } | undefined
    server.use(
      http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json(listed)),
      http.post('*/v1/tenant/functions/f1/hostnames', async ({ request }) => {
        sent = { key: request.headers.get('Idempotency-Key'), body: await request.json() }
        listed = [active, creating]
        return HttpResponse.json({ hostnameId: 'h3' }, { status: 201 })
      }),
    )
    const panel = await openDomains()
    await within(panel).findByTestId('hostname-api.example.com')

    await userEvent.type(within(panel).getByLabelText('Hostname'), ' new.example.net ')
    await userEvent.click(within(panel).getByRole('button', { name: 'Add' }))

    const added = await within(panel).findByTestId('hostname-new.example.net')
    expect(within(added).getByText('Creating')).toBeInTheDocument()
    expect(sent?.body).toEqual({ hostname: 'new.example.net' })
    expect(sent?.key).not.toBeNull()
    expect(within(panel).getByLabelText('Hostname')).toHaveValue('')
  })

  it('asks before deleting, then shows the hostname as Deleting, and offers no delete while one is being added', async () => {
    serve()
    let listed = [active, creating]
    let deleted: string | undefined
    server.use(
      http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json(listed)),
      http.delete('*/v1/tenant/functions/f1/hostnames/:hostnameId', ({ params }) => {
        deleted = params.hostnameId as string
        listed = [{ ...active, status: 'Deleting' }, creating]
        return new HttpResponse(null, { status: 202 })
      }),
    )
    const panel = await openDomains()
    await within(panel).findByTestId('hostname-api.example.com')
    expect(within(panel).queryByRole('button', { name: 'Delete new.example.net' })).not.toBeInTheDocument()

    await userEvent.click(within(panel).getByRole('button', { name: 'Delete api.example.com' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete api.example.com?')).toBeInTheDocument()
    expect(deleted).toBeUndefined()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(deleted).toBe('h1'))
    expect(await within(screen.getByTestId('hostname-api.example.com')).findByText('Deleting')).toBeInTheDocument()
  })

  it('refreshes the list by itself while a hostname waits for DNS, and stops once it is Active', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      serve()
      let reads = 0
      server.use(http.get('*/v1/tenant/functions/f1/hostnames', () => {
        reads += 1
        return HttpResponse.json([{ ...active, status: reads === 1 ? 'WaitingForDns' : 'Active' }])
      }))
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderPage()
      await user.click(await screen.findByRole('tab', { name: 'Domains' }))
      const row = () => screen.getByTestId('hostname-api.example.com')
      expect(await screen.findByText('WaitingForDns')).toBeInTheDocument()

      await vi.advanceTimersByTimeAsync(6_000)
      expect(await within(row()).findByText('Active')).toBeInTheDocument()
      const readsWhenActive = reads

      await vi.advanceTimersByTimeAsync(16_000)
      expect(reads).toBe(readsWhenActive)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    [422, 'INVALID_FUNCTION_HOSTNAME', 'This hostname cannot be added. Use an ASCII name such as app.example.com (a name with other letters in its xn-- form), without *, and not ovc-run.com, openvicloud.com or a name under them.'],
    [422, 'FUNCTION_HOSTNAME_QUOTA_EXCEEDED', 'You have reached the limit of 5 hostnames across all your functions. Delete one first.'],
    [409, 'FUNCTION_HOSTNAME_TAKEN', "This hostname is already used by a function, yours or another account's."],
    [422, 'INVALID_STATUS', 'A function takes a hostname once its first deploy has finished, and not while it is being deleted.'],
  ])('says why an add answered %i %s was refused', async (status, code, sentence) => {
    serve()
    server.use(
      http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json([])),
      http.post('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json({ status, title: 'refused', code }, { status })),
    )
    const panel = await openDomains()
    await within(panel).findByText('No hostname yet')

    await userEvent.type(within(panel).getByLabelText('Hostname'), 'app.example.com')
    await userEvent.click(within(panel).getByRole('button', { name: 'Add' }))

    expect(await within(panel).findByRole('alert')).toHaveTextContent(sentence)
    expect(within(panel).getByLabelText('Hostname')).toHaveValue('app.example.com')
  })

  it('reads in Vietnamese, status words left in English', async () => {
    serve()
    server.use(
      http.get('*/v1/tenant/functions/f1/hostnames', () => HttpResponse.json([active])),
      http.post('*/v1/tenant/functions/f1/hostnames', () =>
        HttpResponse.json({ status: 422, title: 'refused', code: 'FUNCTION_HOSTNAME_QUOTA_EXCEEDED' }, { status: 422 })),
    )
    const panel = await openDomains('vi')
    const row = await within(panel).findByTestId('hostname-api.example.com')
    expect(within(row).getByText('Active')).toBeInTheDocument()
    expect(within(panel).getByRole('columnheader', { name: 'Trỏ CNAME tới' })).toBeInTheDocument()

    await userEvent.type(within(panel).getByLabelText('Tên miền'), 'app.example.com')
    await userEvent.click(within(panel).getByRole('button', { name: 'Thêm' }))
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Bạn đã đạt giới hạn 5 tên miền trên tất cả function. Hãy xoá bớt một tên miền trước.')
  })
})
