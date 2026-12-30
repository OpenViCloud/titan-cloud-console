import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { server } from '@/test/server'
import { api } from '@/lib/api'
import { renderWithProviders } from '@/test/renderWithProviders'
import { FunctionsPage } from './FunctionsPage'

const cluster = { id: 'fn-dev', name: 'Function dev' }
const hello = {
  id: 'f1', name: 'hello', clusterId: 'fn-dev', status: 'Active', url: 'http://fnabc.fn.localhost',
  runningVersionId: 'v1', deployingVersionId: null, requestFailureReason: null, requestFailedAt: null,
  createdAt: '2026-11-29T08:00:00Z',
}
const runtimes = [{ name: 'go', supportEndsOn: null }, { name: 'python3.15', supportEndsOn: '2031-10-31' }]
const sizes = [
  { memoryMiB: 256, cpuMillicores: 250, pricePerHour: 43 },
  { memoryMiB: 512, cpuMillicores: 500, pricePerHour: 85 },
  { memoryMiB: 1024, cpuMillicores: 1000, pricePerHour: 170 },
  { memoryMiB: 2048, cpuMillicores: 2000, pricePerHour: 340 },
]

function withCatalog() {
  server.use(
    http.get('*/v1/function-clusters', () => HttpResponse.json([cluster])),
    http.get('*/v1/function-runtimes', () => HttpResponse.json(runtimes)),
    http.get('*/v1/function-sizes', () => HttpResponse.json(sizes)),
  )
}

function renderPage(lang: 'en' | 'vi' = 'en') {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/functions']}>
      <Routes>
        <Route path="/functions" element={<FunctionsPage />} />
        <Route path="/functions/:functionId" element={<p>detail page</p>} />
      </Routes>
    </MemoryRouter>,
    { lang },
  )
}

// jsdom's Blob has no stream(): read it the way the DOM can.
function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

const zip = (bytes = 10) => new File([new Uint8Array(bytes)], 'code.zip', { type: 'application/zip' })

async function fillCreateForm(file = zip()) {
  await userEvent.click(await screen.findByRole('button', { name: 'Create function' }))
  const dialog = await screen.findByRole('dialog')
  await userEvent.type(within(dialog).getByLabelText('Name'), 'hello')
  await waitFor(() => expect(within(dialog).getByRole('option', { name: /python3\.15/ })).toBeInTheDocument())
  await userEvent.selectOptions(within(dialog).getByLabelText('Runtime'), 'python3.15')
  await userEvent.type(within(dialog).getByLabelText('Handler'), 'main.handler')
  await userEvent.upload(within(dialog).getByLabelText('Code (zip)'), file)
  return dialog
}

describe('FunctionsPage', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lists each function with its status, URL and date', async () => {
    withCatalog()
    server.use(http.get('*/v1/tenant/functions', () => HttpResponse.json([hello])))
    renderPage()
    await waitFor(() => expect(screen.getByRole('link', { name: 'hello' })).toHaveAttribute('href', '/functions/f1'))
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'http://fnabc.fn.localhost' })).toHaveAttribute('href', 'http://fnabc.fn.localhost')
    expect(screen.getByText('Nov 29, 2026')).toBeInTheDocument()
  })

  it('shows the empty state', async () => {
    withCatalog()
    renderPage()
    await waitFor(() => expect(screen.getByText('No functions yet')).toBeInTheDocument())
  })

  it('says functions are not available on a host without a function cluster, and offers no create', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByText('Functions are not available here yet.')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Create function' })).not.toBeInTheDocument()
  })

  it('creates the function, uploads the zip with its config, deploys that version, then opens the function', async () => {
    withCatalog()
    let created: unknown
    let deployed: unknown
    let keys = 0
    server.use(
      http.post('*/v1/tenant/functions', async ({ request }) => {
        created = await request.json()
        keys += request.headers.get('Idempotency-Key') === null ? 0 : 1
        return HttpResponse.json({ functionId: 'f9' }, { status: 201 })
      }),
      // jsdom's XHR sends a Blob part as the text "undefined", so the form is read where the portal hands it to axios.
      http.post('*/v1/tenant/functions/f9/versions', ({ request }) => {
        keys += request.headers.get('Idempotency-Key') === null ? 0 : 1
        return HttpResponse.json({ versionId: 'v9' }, { status: 201 })
      }),
      http.post('*/v1/tenant/functions/f9/deploy', async ({ request }) => {
        deployed = await request.json()
        return new HttpResponse(null, { status: 202 })
      }),
    )
    const post = vi.spyOn(api, 'post')
    renderPage()
    const dialog = await fillCreateForm(zip(42))
    // A new function has no version to keep the code of: no choice, the zip is the code.
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()
    await userEvent.selectOptions(within(dialog).getByLabelText('Memory'), '512')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add variable' }))
    await userEvent.type(within(dialog).getByLabelText('Name of variable 1'), 'LOG_LEVEL')
    await userEvent.type(within(dialog).getByLabelText('Value of variable 1'), 'info')
    await userEvent.type(within(dialog).getByLabelText('Schedule (cron, UTC)'), '*/5 * * * *')
    expect(within(dialog).getByLabelText('Minimum instances')).toHaveValue(0)
    expect(within(dialog).getByLabelText('Maximum instances')).toHaveValue(10)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))

    await waitFor(() => expect(screen.getByText('detail page')).toBeInTheDocument())
    const uploadCall = post.mock.calls.find(([url]) => url === '/v1/tenant/functions/f9/versions')!
    const form = uploadCall[1] as FormData
    const part = form.get('config') as Blob
    expect(part.type).toBe('application/json')
    const config: unknown = JSON.parse(await readText(part))
    const codeSize = (form.get('code') as File).size
    expect((form.get('code') as File).name).toBe('code.zip')
    expect(created).toEqual({ name: 'hello', clusterId: 'fn-dev' })
    expect(config).toEqual({
      runtime: 'python3.15', handler: 'main.handler', memoryMiB: 512, timeoutSeconds: 30, minInstances: 0, maxInstances: 10,
      env: { LOG_LEVEL: 'info' }, schedule: '*/5 * * * *',
    })
    expect(codeSize).toBe(42)
    expect(deployed).toEqual({ versionId: 'v9' })
    expect(keys).toBe(2)
  })

  // The size is what a customer pays for, so the form says what each one costs while an instance is alive and that an idle
  // function costs nothing (titan-ops features/ovc-function/design.md#function-billing).
  it('offers the four sizes with their CPU and what an hour of a live instance costs', async () => {
    withCatalog()
    renderPage()
    const dialog = await fillCreateForm()

    const memory = within(dialog).getByLabelText('Memory')
    await waitFor(() => expect(within(memory).getAllByRole('option')).toHaveLength(4))
    expect(within(memory).getAllByRole('option').map(o => (o as HTMLOptionElement).value)).toEqual(['256', '512', '1024', '2048'])
    expect(within(memory).getByRole('option', { name: '256 MiB · 0.25 vCPU · 43 ₫/hour' })).toBeInTheDocument()
    expect(memory).toHaveValue('256')
    expect(within(memory).getByRole('option', { name: '2048 MiB · 2 vCPU · 340 ₫/hour' })).toBeInTheDocument()
    expect(within(dialog).getByText(/a function with no instance costs nothing/i)).toBeInTheDocument()
  })

  it('limits the timeout input to the range the form accepts', async () => {
    withCatalog()
    renderPage()
    const dialog = await fillCreateForm()

    const timeout = within(dialog).getByLabelText('Timeout (seconds)')
    expect(timeout).toHaveAttribute('min', '15')
    expect(timeout).toHaveAttribute('max', '60')
    expect(within(dialog).getByText('How long a call to the function\'s URL may last, 15 to 60 seconds.')).toBeInTheDocument()
  })

  // A call through the internet is cut at about 100 seconds, so a scheduled run is the only thing that may last longer; its
  // timeout is a field of its own, there only while there is a schedule.
  it('asks for the run timeout of a schedule only once there is a schedule, and sends it with the config', async () => {
    withCatalog()
    server.use(
      http.post('*/v1/tenant/functions', () => HttpResponse.json({ functionId: 'f9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/versions', () => HttpResponse.json({ versionId: 'v9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/deploy', () => new HttpResponse(null, { status: 202 })),
    )
    const post = vi.spyOn(api, 'post')
    renderPage()
    const dialog = await fillCreateForm()
    expect(within(dialog).queryByLabelText('Run timeout (seconds)')).not.toBeInTheDocument()

    await userEvent.type(within(dialog).getByLabelText('Schedule (cron, UTC)'), '*/5 * * * *')
    const run = within(dialog).getByLabelText('Run timeout (seconds)')
    expect([run.getAttribute('min'), run.getAttribute('max')]).toEqual(['15', '300'])
    expect(run).toHaveValue(null)
    await userEvent.type(run, '120')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))

    await waitFor(() => expect(post.mock.calls.some(([url]) => url === '/v1/tenant/functions/f9/versions')).toBe(true))
    const form = post.mock.calls.find(([url]) => url === '/v1/tenant/functions/f9/versions')![1] as FormData
    expect(JSON.parse(await readText(form.get('config') as Blob))).toMatchObject({ timeoutSeconds: 30, cronTimeoutSeconds: 120, schedule: '*/5 * * * *' })
  })

  it('limits the instances to 0 to 9 kept and 1 to 10 at most, and says the ceiling over all the functions', async () => {
    withCatalog()
    renderPage()
    const dialog = await fillCreateForm()

    const min = within(dialog).getByLabelText('Minimum instances')
    const max = within(dialog).getByLabelText('Maximum instances')
    expect([min.getAttribute('min'), min.getAttribute('max'), max.getAttribute('min'), max.getAttribute('max')]).toEqual(['0', '9', '1', '10'])
    expect(within(dialog).getByText(/The minimums of all your functions together are at most 10/)).toBeInTheDocument()
  })

  it('sends the instances the create form was edited to, and names a pair that is not valid before anything is sent', async () => {
    withCatalog()
    let created = 0
    server.use(
      http.post('*/v1/tenant/functions', () => { created += 1; return HttpResponse.json({ functionId: 'f9' }, { status: 201 }) }),
      http.post('*/v1/tenant/functions/f9/versions', () => HttpResponse.json({ versionId: 'v9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/deploy', () => new HttpResponse(null, { status: 202 })),
    )
    const post = vi.spyOn(api, 'post')
    renderPage()
    const dialog = await fillCreateForm()
    const min = within(dialog).getByLabelText('Minimum instances')
    const max = within(dialog).getByLabelText('Maximum instances')

    await userEvent.clear(min)
    await userEvent.type(min, '3')
    await userEvent.clear(max)
    await userEvent.type(max, '3')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('the minimum must be below the maximum')
    expect(created).toBe(0)

    await userEvent.clear(max)
    await userEvent.type(max, '6')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    await waitFor(() => expect(screen.getByText('detail page')).toBeInTheDocument())
    const form = post.mock.calls.find(([url]) => url === '/v1/tenant/functions/f9/versions')![1] as FormData
    expect(JSON.parse(await readText(form.get('config') as Blob))).toMatchObject({ minInstances: 3, maxInstances: 6 })
  })

  it('reads the size line in Vietnamese', async () => {
    withCatalog()
    renderPage('vi')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo function' }))
    const dialog = await screen.findByRole('dialog')

    const memory = within(dialog).getByLabelText('Bộ nhớ')
    expect(await within(memory).findByRole('option', { name: '512 MiB · 0,5 vCPU · 85 ₫/giờ' })).toBeInTheDocument()
  })

  it('asks no handler for Go', async () => {
    withCatalog()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create function' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'go' })).toBeInTheDocument())
    await userEvent.selectOptions(within(dialog).getByLabelText('Runtime'), 'go')
    expect(within(dialog).queryByLabelText('Handler')).not.toBeInTheDocument()
  })

  it('names a mistake before anything is sent: a reserved variable name, a zip over 50 MiB', async () => {
    withCatalog()
    let posts = 0
    server.use(http.post('*/v1/tenant/functions', () => { posts += 1; return HttpResponse.json({ functionId: 'f9' }, { status: 201 }) }))
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add variable' }))
    await userEvent.type(within(dialog).getByLabelText('Name of variable 1'), 'PORT')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('“PORT” is set by the platform; pick another name')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove row 1' }))
    await userEvent.upload(within(dialog).getByLabelText('Code (zip)'), zip(50 * 1024 * 1024 + 1))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The zip is over 50 MiB')
    expect(posts).toBe(0)
  })

  it.each([
    ['FUNCTION_QUOTA_EXCEEDED', 422, 'You have reached the limit of 20 functions. Delete one first.'],
    ['TENANT_SUSPENDED', 403, 'Your account is suspended. You can look, but not change anything.'],
  ])('says why the server refused the create: %s', async (code, status, text) => {
    withCatalog()
    server.use(http.post('*/v1/tenant/functions', () => HttpResponse.json({ status, title: 'refused', code }, { status })))
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(text)
  })

  // The browser words its own refusal of a number out of range in its own language, so the form refuses it itself.
  it('names a number out of its range in the words of the portal, before anything is sent', async () => {
    withCatalog()
    let created = 0
    server.use(http.post('*/v1/tenant/functions', () => { created += 1; return HttpResponse.json({ functionId: 'f9' }, { status: 201 }) }))
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.type(within(dialog).getByLabelText('Schedule (cron, UTC)'), '*/5 * * * *')
    const submit = within(dialog).getByRole('button', { name: 'Create and deploy' })
    const fill = async (label: string, value: string) => {
      const field = within(dialog).getByLabelText(label)
      await userEvent.clear(field)
      await userEvent.type(field, value)
    }

    for (const [label, wrong, right, sentence] of [
      ['Timeout (seconds)', '90', '30', 'Timeout is 15 to 60 seconds'],
      ['Run timeout (seconds)', '400', '120', 'Run timeout is 15 to 300 seconds'],
      ['Maximum instances', '11', '10', 'maximum instances is 1 to 10'],
    ]) {
      await fill(label, wrong)
      await userEvent.click(submit)
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(sentence)
      await fill(label, right)
      expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    }
    expect(created).toBe(0)
  })

  // A lone "-" reads as an empty value: without its own case the version would run cron with the function's timeout.
  it('refuses a run timeout the browser cannot read as a number', async () => {
    withCatalog()
    let created = 0
    server.use(http.post('*/v1/tenant/functions', () => { created += 1; return HttpResponse.json({ functionId: 'f9' }, { status: 201 }) }))
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.type(within(dialog).getByLabelText('Schedule (cron, UTC)'), '*/5 * * * *')
    const run = within(dialog).getByLabelText('Run timeout (seconds)')
    // jsdom never reports badInput, so the test states it.
    Object.defineProperty(run, 'validity', { configurable: true, value: { badInput: true } })
    fireEvent.input(run)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Run timeout is 15 to 300 seconds')
    expect(created).toBe(0)
  })

  it('says under the runtime until when the chosen one is supported, and lists the names alone', async () => {
    withCatalog()
    renderPage()
    const dialog = await fillCreateForm()

    const runtime = within(dialog).getByLabelText('Runtime')
    expect(within(runtime).getByRole('option', { name: 'python3.15' })).toBeInTheDocument()
    expect(runtime).toHaveAccessibleDescription('Supported until Oct 31, 2031.')
    await userEvent.selectOptions(runtime, 'go')
    expect(runtime).not.toHaveAccessibleDescription()
  })

  it('drops the sentence of a mistake once that mistake is corrected, before the next submit', async () => {
    withCatalog()
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Create function' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Name is required')

    await userEvent.clear(within(dialog).getByLabelText('Timeout (seconds)'))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Name is required')

    await userEvent.type(within(dialog).getByLabelText('Name'), 'hello')
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('words the choice of the zip in the language of the portal and names the file picked', async () => {
    withCatalog()
    renderPage('vi')
    await userEvent.click(await screen.findByRole('button', { name: 'Tạo function' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Chọn file')).toBeInTheDocument()
    expect(within(dialog).getByText('Chưa chọn file nào')).toBeInTheDocument()

    await userEvent.upload(within(dialog).getByLabelText('Code (zip)'), zip())
    expect(within(dialog).getByText('code.zip')).toBeInTheDocument()
    expect(within(dialog).queryByText('Chưa chọn file nào')).toBeNull()
  })

  it('keeps a function created before the upload failed, and the next submit uploads to it instead of creating again', async () => {
    withCatalog()
    let creates = 0
    let uploads = 0
    server.use(
      http.post('*/v1/tenant/functions', () => { creates += 1; return HttpResponse.json({ functionId: 'f9' }, { status: 201 }) }),
      http.post('*/v1/tenant/functions/f9/versions', () => {
        uploads += 1
        return uploads === 1
          ? HttpResponse.json({ status: 422, title: 'The zip has no main.py.', code: 'FUNCTION_CODE_INVALID' }, { status: 422 })
          : HttpResponse.json({ versionId: 'v9' }, { status: 201 })
      }),
      http.post('*/v1/tenant/functions/f9/deploy', () => new HttpResponse(null, { status: 202 })),
    )
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The function hello was created, but the upload or the deploy failed.')
    expect(alert).toHaveTextContent('The zip was refused: The zip has no main.py.')
    expect(within(dialog).getByLabelText('Name')).toBeDisabled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    await waitFor(() => expect(screen.getByText('detail page')).toBeInTheDocument())
    expect(creates).toBe(1)
    expect(uploads).toBe(2)
  })

  it('reads in Vietnamese', async () => {
    withCatalog()
    server.use(http.get('*/v1/tenant/functions', () => HttpResponse.json([hello])))
    renderPage('vi')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Function' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Tạo function' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Trạng thái' })).toBeInTheDocument()
  })

  it('says the catalog failed, not that functions are unavailable, when the cluster list cannot be read', async () => {
    server.use(http.get('*/v1/function-clusters', () => HttpResponse.json(null, { status: 500 })))
    renderPage()
    expect(await screen.findByText('Failed to load where functions run. Please refresh the page.')).toBeInTheDocument()
    expect(screen.queryByText('Functions are not available here yet.')).not.toBeInTheDocument()
  })

  it('after a deploy that did not start, the next submit deploys the version already uploaded, not a second one', async () => {
    withCatalog()
    let uploads = 0
    let deploys = 0
    server.use(
      http.post('*/v1/tenant/functions', () => HttpResponse.json({ functionId: 'f9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/versions', () => { uploads += 1; return HttpResponse.json({ versionId: 'v9' }, { status: 201 }) }),
      http.post('*/v1/tenant/functions/f9/deploy', () => {
        deploys += 1
        return deploys === 1
          ? HttpResponse.json({ status: 422, title: 'not ready', code: 'FUNCTION_RUNTIME_NOT_USABLE' }, { status: 422 })
          : new HttpResponse(null, { status: 202 })
      }),
    )
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('The version was uploaded, but its deploy did not start.')
    expect(alert).toHaveTextContent('its runtime is not available where the function runs, or its code is missing.')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    await waitFor(() => expect(screen.getByText('detail page')).toBeInTheDocument())
    expect(uploads).toBe(1)
    expect(deploys).toBe(2)
  })

  it('puts a secret at Latest again when another secret is picked', async () => {
    withCatalog()
    server.use(http.get('*/v1/tenant/function-secrets', () => HttpResponse.json([
      { name: 'DB', createdAt: '2026-11-28T10:00:00Z', latestVersion: 2, versions: [{ version: 2, createdAt: '2026-11-29T10:00:00Z' }, { version: 1, createdAt: '2026-11-28T10:00:00Z' }], usedBy: [] },
      { name: 'API', createdAt: '2026-11-28T10:00:00Z', latestVersion: 1, versions: [{ version: 1, createdAt: '2026-11-28T10:00:00Z' }], usedBy: [] },
    ])))
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Add secret' }))
    await userEvent.selectOptions(within(dialog).getByLabelText('Secret 1'), 'DB')
    await userEvent.selectOptions(within(dialog).getByLabelText('Version of secret 1'), '1')
    expect(within(dialog).getByLabelText('Version of secret 1')).toHaveValue('1')
    await userEvent.selectOptions(within(dialog).getByLabelText('Secret 1'), 'API')
    expect(within(dialog).getByLabelText('Version of secret 1')).toHaveValue('latest')
  })

  it('locks the form once the version is uploaded, so the retry deploys exactly what was uploaded', async () => {
    withCatalog()
    server.use(
      http.post('*/v1/tenant/functions', () => HttpResponse.json({ functionId: 'f9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/versions', () => HttpResponse.json({ versionId: 'v9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/deploy', () =>
        HttpResponse.json({ status: 422, title: 'busy', code: 'INVALID_STATUS' }, { status: 422 })),
    )
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    await within(dialog).findByRole('alert')
    expect(within(dialog).getByLabelText('Runtime')).toBeDisabled()
    expect(within(dialog).getByLabelText('Handler')).toBeDisabled()
    expect(within(dialog).getByLabelText('Code (zip)')).toBeDisabled()
    expect(within(dialog).getByLabelText('Schedule (cron, UTC)')).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Add variable' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: 'Create and deploy' })).toBeEnabled()
  })

  it('uploads again when the version it uploaded is gone by the time of the deploy', async () => {
    withCatalog()
    let uploads = 0
    let deploys = 0
    server.use(
      http.post('*/v1/tenant/functions', () => HttpResponse.json({ functionId: 'f9' }, { status: 201 })),
      http.post('*/v1/tenant/functions/f9/versions', () => { uploads += 1; return HttpResponse.json({ versionId: `v${uploads}` }, { status: 201 }) }),
      http.post('*/v1/tenant/functions/f9/deploy', () => {
        deploys += 1
        return deploys === 1
          ? HttpResponse.json({ status: 404, title: 'gone', code: 'FUNCTION_VERSION_NOT_FOUND' }, { status: 404 })
          : new HttpResponse(null, { status: 202 })
      }),
    )
    renderPage()
    const dialog = await fillCreateForm()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The uploaded version is no longer kept. Submit again to upload it anew.')
    expect(within(dialog).getByLabelText('Code (zip)')).toBeEnabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create and deploy' }))
    await waitFor(() => expect(screen.getByText('detail page')).toBeInTheDocument())
    expect(uploads).toBe(2)
  })
})
