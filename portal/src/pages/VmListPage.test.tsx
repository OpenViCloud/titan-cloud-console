import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/server'
import { renderWithProviders } from '@/test/renderWithProviders'
import { MemoryRouter } from 'react-router-dom'
import { VmListPage } from './VmListPage'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

import { toast } from 'sonner'

// A VM has one status (lib/vmState.ts); a request that gave up is a field of its own.
const st = (status: string) =>
  ({
    status,
    requestFailureReason: null as string | null,
    requestFailedAt: null as string | null,
  })

const vm = (overrides = {}) => ({
  id: 'vm-1', name: 'web-01', ...st('Running'), ipAddress: '10.0.0.5',
  networkId: 'n1', vmOfferingId: 'so1', templateId: 't1',
  clusterId: 'z1', diskSizeGb: 50, createdAt: '2026-01-01T00:00:00Z',
  publicIpv6Address: null,
  ...overrides,
})

// The VM form sends only once cluster, network, template and size are chosen, and network and template open after the
// cluster: pick the first option of every select still empty, twice for the ones the cluster opened, then the first
// radio of the template and size groups that have none checked.
async function chooseEveryFirstOption() {
  for (let pass = 0; pass < 2; pass++) {
    for (const select of screen.queryAllByRole('combobox') as HTMLSelectElement[]) {
      const first = select.querySelectorAll('option')[1]
      if (select.value === '' && first !== undefined) {
        await userEvent.selectOptions(select, first.getAttribute('value')!)
      }
    }
  }
  for (const name of ['Template', 'Size']) {
    const radios = within(await screen.findByRole('radiogroup', { name })).getAllByRole('radio') as HTMLInputElement[]
    if (!radios.some(radio => radio.checked)) {
      await userEvent.click(radios[0])
    }
  }
}

describe('VmListPage', () => {
  beforeEach(() => vi.clearAllMocks())
  it('shows empty state when no VMs', async () => {
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('No virtual machines')).toBeInTheDocument())
  })

  it('shows the empty list in Vietnamese', async () => {
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>, { lang: 'vi' })
    await waitFor(() => expect(screen.getByText('Chưa có máy ảo')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Máy ảo' })).toBeInTheDocument()
    expect(screen.getByText('Tạo VM đầu tiên để bắt đầu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tạo VM' })).toBeInTheDocument()
  })

  it('shows a VM row in Vietnamese, the status badge staying English', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>, { lang: 'vi' })
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('1 máy')).toBeInTheDocument()
    expect(screen.getByText('IPv4 riêng')).toBeInTheDocument()
    expect(screen.getByText('IPv6 công khai')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Quản lý' })).toHaveAttribute('href', expect.stringContaining('/vms/'))
    expect(screen.getByText('Running')).toBeInTheDocument()
  })

  it('shows VM row with name and status badge', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.getByText('10.0.0.5')).toBeInTheDocument()
  })

  // titan-ops features/backup/design.md#restore-as-new-resource
  describe('a VM restored from a backup', () => {
    const description =
      'Restored from a backup by the platform. Free of charge and outside your quota until you delete it. Snapshots you take of it are limited and billed as usual.'

    it('carries the label by its name, and an ordinary VM beside it does not', async () => {
      server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([
        vm({ id: 'vm-r', name: 'web-restored', restoredFromBackup: true }),
        vm({ id: 'vm-o', name: 'web-plain', restoredFromBackup: false }),
      ])))
      renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
      await waitFor(() => expect(screen.getByText('web-restored')).toBeInTheDocument())
      const restoredRow = screen.getByText('web-restored').closest('li') as HTMLElement
      const plainRow = screen.getByText('web-plain').closest('li') as HTMLElement
      expect(within(restoredRow).getByText('Restored · free')).toHaveTextContent(description)
      expect(within(plainRow).queryByText('Restored · free')).not.toBeInTheDocument()
      expect(screen.getAllByText('Restored · free')).toHaveLength(1)
    })

    it('carries the label in Vietnamese', async () => {
      server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm({ restoredFromBackup: true })])))
      renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>, { lang: 'vi' })
      await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
      expect(screen.getByText('Đã khôi phục · miễn phí')).toHaveTextContent(
        'Nền tảng đã khôi phục tài nguyên này từ một bản sao lưu. Miễn phí và không tính vào hạn mức cho tới khi bạn xoá. Snapshot bạn tạo từ nó vẫn có giới hạn và tính tiền như thường.',
      )
      expect(screen.queryByText('Restored · free')).not.toBeInTheDocument()
    })

    it('shows no label when the control plane does not send the field yet', async () => {
      server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])))
      renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
      await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
      expect(screen.queryByText('Restored · free')).not.toBeInTheDocument()
    })
  })

  it('shows dash for null IP', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm({ ipAddress: null })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1)
  })

  // The server refuses a delete while the create waits (it may still instantiate), so the button is held back
  // (titan-ops features/vm/design.md#requests-follow-incus).
  it('holds Delete back while the create waits', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Creating'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Creating')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /delete/i })).toBeDisabled()
  })

  // A request ended but its report could not read the instance: the next observation replaces Unknown. The instance
  // exists, so Delete is the way out; nothing else is offered until Incus has a word for it.
  it('shows an Unknown VM with Delete and neither Stop nor Start', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm({ ...st('Unknown'), ipAddress: null })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Unknown')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^stop$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^start$/i })).not.toBeInTheDocument()
  })

  // The server refuses the delete until the start or stop ends (titan-ops features/vm/design.md#conflict-and-delete-wins).
  it.each(['Starting', 'Stopping'])('holds Delete back while the VM is %s', async status => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st(status))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText(status)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeDisabled()
  })

  // A refusal the portal has no copy for gets the generic toast: it says the delete failed.
  it('says the delete failed when the server refuses it with VM_INVALID_STATUS', async () => {
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])),
      http.delete('*/v1/tenant/vms/vm-1', () => HttpResponse.json({ code: 'VM_INVALID_STATUS' }, { status: 422 })),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /confirm/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to delete VM. Please try again.'))
  })

  // The reconciler did not find the instance: the badge says so, and Delete is the way out.
  it('shows a VM Incus did not find as Not found, with Delete and neither Stop nor Start', async () => {
    server.use(http.get('*/v1/tenant/vms', () =>
      HttpResponse.json([vm({ ...st('NotFound'), ipAddress: null })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Not found')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^stop$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^start$/i })).not.toBeInTheDocument()
  })

  // A create that gave up before Incus made an instance: the fixed reason is the tenant's to read, and Delete clears
  // the row.
  it('shows a refused create as Failed with its reason, and offers Delete', async () => {
    server.use(http.get('*/v1/tenant/vms', () =>
      HttpResponse.json([vm({
        ...st('Failed'), ipAddress: null,
        requestFailureReason: 'Public IPv6 is not available yet. Please create the VM without it.',
        requestFailedAt: '2026-10-10T08:00:00Z',
      })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Failed')).toBeInTheDocument()
    expect(screen.getByText('Public IPv6 is not available yet. Please create the VM without it.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^stop$/i })).not.toBeInTheDocument()
  })

  it('shows confirmation dialog on delete click', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    expect(screen.getByText(/delete web-01/i)).toBeInTheDocument()
  })

  it('calls DELETE API and closes dialog on confirm', async () => {
    let deleted = false
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])),
      http.delete('*/v1/tenant/vms/vm-1', () => { deleted = true; return HttpResponse.json(null, { status: 202 }) }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /confirm/i }))
    await waitFor(() => expect(deleted).toBe(true))
  })

  // AT-P11 — error state when API fails
  it('shows error banner and hides table when GET vms returns 500', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json(null, { status: 500 })))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText(/failed to load virtual machines/i)).toBeInTheDocument())
    expect(screen.queryByRole('list', { name: 'Virtual machines' })).not.toBeInTheDocument()
  })

  // AT-P20 — delete success toast
  it('shows success toast after VM deleted', async () => {
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])),
      http.delete('*/v1/tenant/vms/vm-1', () => HttpResponse.json(null, { status: 202 })),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /confirm/i }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Virtual machine deleted'))
  })

  // Delete refused while a load balancer sends to the VM (422 VM_IS_LOAD_BALANCER_BACKEND): the customer learns what
  // to change, not "try again".
  it('shows specific error toast when VM_IS_LOAD_BALANCER_BACKEND', async () => {
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])),
      http.delete('*/v1/tenant/vms/vm-1', () =>
        HttpResponse.json({ code: 'VM_IS_LOAD_BALANCER_BACKEND' }, { status: 422 })
      ),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /confirm/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'Cannot delete: a load balancer sends traffic to this VM — remove it from the load balancer first'))
  })

  // AT-P22 — delete error toast (no inline banner)
  it('shows error toast when delete fails and no inline banner', async () => {
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm()])),
      http.delete('*/v1/tenant/vms/vm-1', () => HttpResponse.json(null, { status: 500 })),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /confirm/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Failed to delete VM. Please try again.'))
    expect(screen.queryByText(/failed to delete vm/i)).not.toBeInTheDocument()
  })

  // AT-P-IPv6-01-1 — shows IPv6 address in row
  it('shows publicIpv6Address when set', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm({ publicIpv6Address: '2001:db8::1' })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('2001:db8::1')).toBeInTheDocument()
  })

  // AT-P-IPv6-01-2 — shows dash when IPv6 null
  it('shows dash for null publicIpv6Address', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm({ publicIpv6Address: null })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1)
  })

  // Public IPv6 is asked for on the network (titan-ops features/network/design.md#ipv6-public): the VM form has no box for it
  it('the create VM form has no public IPv6 box and sends no enablePublicIpv6', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.get('*/v1/tenant/networks', () => HttpResponse.json([{ id: 'n1', name: 'default', status: 'Created', requestFailureReason: null, cidr: null, gateway: null, publicIpv6Subnet: null, clusterId: 'z1', createdAt: '2026-01-01T00:00:00Z' }])),
      http.get('*/v1/clusters', () => HttpResponse.json([{ id: 'z1', name: 'Cluster 1' }])),
      http.get('*/v1/templates', () => HttpResponse.json([{ id: 't1', name: 'Ubuntu', os: 'Ubuntu' }])),
      http.get('*/v1/vm-offerings', () => HttpResponse.json([{ id: 'm', name: 'Medium', vcpu: 2, memoryMb: 4096, pricePerHour: 311.256 }])),
      http.post('*/v1/tenant/vms', async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ id: 'vm-new' }, { status: 202 })
      }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: /create vm/i }))
    await waitFor(() => expect(screen.getByPlaceholderText(/e\.g\. web/i)).toBeInTheDocument())
    expect(screen.queryByLabelText(/public ipv6/i)).not.toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText(/e\.g\. web/i), 'my-vm')
    await chooseEveryFirstOption()
    await userEvent.click(screen.getByRole('button', { name: /^create vm$/i }))
    await waitFor(() => expect(capturedBody.name).toBe('my-vm'))
    expect(capturedBody).not.toHaveProperty('enablePublicIpv6')
  })

  // A tenant gets one network, `default`, when it is approved (titan-ops features/network/design.md#default-network):
  // the cluster's only usable network is the one the VM goes on, so the form picks it.
  it('picks the network when the chosen cluster has only one, and sends it', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.get('*/v1/tenant/networks', () => HttpResponse.json([{ id: 'n1', name: 'default', status: 'Created', requestFailureReason: null, cidr: null, gateway: null, publicIpv6Subnet: null, clusterId: 'z1', createdAt: '2026-01-01T00:00:00Z' }, { id: 'n2', name: 'other', status: 'Created', requestFailureReason: null, cidr: null, gateway: null, publicIpv6Subnet: null, clusterId: 'z2', createdAt: '2026-01-01T00:00:00Z' }])),
      http.get('*/v1/clusters', () => HttpResponse.json([{ id: 'z1', name: 'Cluster 1' }, { id: 'z2', name: 'Cluster 2' }])),
      http.get('*/v1/templates', () => HttpResponse.json([{ id: 't1', name: 'Ubuntu', os: 'Ubuntu' }])),
      http.get('*/v1/vm-offerings', () => HttpResponse.json([{ id: 'm', name: 'Medium', vcpu: 2, memoryMb: 4096, pricePerHour: 311.256 }])),
      http.post('*/v1/tenant/vms', async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ id: 'vm-new' }, { status: 202 })
      }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: /create vm/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: 'Cluster 1' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Cluster' }), 'z1')
    expect((screen.getByRole('combobox', { name: 'Network' }) as HTMLSelectElement).value).toBe('n1')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Cluster' }), 'z2')
    expect((screen.getByRole('combobox', { name: 'Network' }) as HTMLSelectElement).value).toBe('n2')
    await userEvent.type(screen.getByPlaceholderText(/e\.g\. web/i), 'my-vm')
    await chooseEveryFirstOption()
    await userEvent.click(screen.getByRole('button', { name: /^create vm$/i }))
    await waitFor(() => expect(capturedBody.networkId).toBe('n2'))
  })

  it('leaves the network to choose when the chosen cluster has two', async () => {
    server.use(
      http.get('*/v1/tenant/networks', () => HttpResponse.json([{ id: 'n1', name: 'default', status: 'Created', requestFailureReason: null, cidr: null, gateway: null, publicIpv6Subnet: null, clusterId: 'z1', createdAt: '2026-01-01T00:00:00Z' }, { id: 'n2', name: 'second', status: 'Created', requestFailureReason: null, cidr: null, gateway: null, publicIpv6Subnet: null, clusterId: 'z1', createdAt: '2026-01-01T00:00:00Z' }])),
      http.get('*/v1/clusters', () => HttpResponse.json([{ id: 'z1', name: 'Cluster 1' }])),
      http.get('*/v1/templates', () => HttpResponse.json([{ id: 't1', name: 'Ubuntu', os: 'Ubuntu' }])),
      http.get('*/v1/vm-offerings', () => HttpResponse.json([{ id: 'm', name: 'Medium', vcpu: 2, memoryMb: 4096, pricePerHour: 311.256 }])),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: /create vm/i }))
    await waitFor(() => expect(screen.getByRole('option', { name: 'Cluster 1' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Cluster' }), 'z1')
    expect((screen.getByRole('combobox', { name: 'Network' }) as HTMLSelectElement).value).toBe('')
  })

  // AT-P15 — create success toast
  it('shows success toast after VM created', async () => {
    server.use(
      http.get('*/v1/tenant/networks', () => HttpResponse.json([{ id: 'n1', name: 'default', status: 'Created', requestFailureReason: null, cidr: null, gateway: null, clusterId: 'z1', createdAt: '2026-01-01T00:00:00Z' }])),
      http.get('*/v1/clusters', () => HttpResponse.json([{ id: 'z1', name: 'Cluster 1' }])),
      http.get('*/v1/templates', () => HttpResponse.json([{ id: 't1', name: 'Ubuntu', os: 'Ubuntu' }])),
      http.get('*/v1/vm-offerings', () => HttpResponse.json([{ id: 'm', name: 'Medium', vcpu: 2, memoryMb: 4096, pricePerHour: 311.256 }])),
      http.post('*/v1/tenant/vms', () => HttpResponse.json({ id: 'vm-new' }, { status: 202 })),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: /create vm/i }))
    await waitFor(() => expect(screen.queryByText(/no active networks/i)).not.toBeInTheDocument())
    await userEvent.type(screen.getByPlaceholderText(/e\.g\. web/i), 'my-vm')
    await chooseEveryFirstOption()
    await userEvent.click(screen.getByRole('button', { name: /^create vm$/i }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Virtual machine created'))
  })

  // ── US-STOP-UI — stop/start actions ──────────────────────────────────────
  // UI-T1 — Stop shown for Running, Start hidden
  it('shows Stop button for Running VM and hides Start', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Running'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^start$/i })).not.toBeInTheDocument()
  })

  // UI-T2 — Start shown for Stopped, Stop hidden
  it('shows Start button for Stopped VM and hides Stop', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Stopped'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^stop$/i })).not.toBeInTheDocument()
  })

  // Ready is a running guest that also told Incus it is ready: Stop, as for Running.
  it('shows a Ready VM as Ready with Stop', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Ready'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^start$/i })).not.toBeInTheDocument()
  })

  // Incus stops a frozen instance and `start` resumes it (titan-ops features/vm/design.md#requests-follow-incus): both are offered.
  it('shows a Frozen VM with Stop and Resume', async () => {
    let started = false
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Frozen'))])),
      http.post('*/v1/tenant/vms/vm-1/start', () => { started = true; return HttpResponse.json(null, { status: 202 }) }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Frozen')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^resume$/i }))
    await waitFor(() => expect(started).toBe(true))
  })

  // Error: the qemu process is alive but Incus cannot drive it; stop and delete only.
  it('shows an Error VM with Stop and Delete, not Start', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Error'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Error')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^start$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeEnabled()
  })

  // Stop calls the API; the pending affordance comes from the server's status, not from the page remembering what
  // it clicked. The handler flips what GET returns, as the CP does.
  it('calls POST /stop and shows Stopping pending once the server reports it', async () => {
    let stopped = false
    server.use(
      http.get('*/v1/tenant/vms', () =>
        HttpResponse.json([vm(stopped ? st('Stopping') : st('Running'))])),
      http.post('*/v1/tenant/vms/vm-1/stop', () => { stopped = true; return HttpResponse.json(null, { status: 202 }) }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /^stop$/i }))
    await waitFor(() => expect(stopped).toBe(true))
    await waitFor(() => expect(screen.getByRole('button', { name: /stopping/i })).toBeDisabled())
    expect(screen.getByText('Stopping')).toBeInTheDocument()
  })

  // UI-T5 — Start calls API + pending affordance from the server
  it('calls POST /start and shows Starting pending once the server reports it', async () => {
    let started = false
    server.use(
      http.get('*/v1/tenant/vms', () =>
        HttpResponse.json([vm(started ? st('Starting') : st('Stopped'))])),
      http.post('*/v1/tenant/vms/vm-1/start', () => { started = true; return HttpResponse.json(null, { status: 202 }) }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /^start$/i }))
    await waitFor(() => expect(started).toBe(true))
    await waitFor(() => expect(screen.getByRole('button', { name: /starting/i })).toBeDisabled())
    expect(screen.getByText('Starting')).toBeInTheDocument()
  })

  // Pending clears once the stop's report lands (status Stopped)
  it('clears pending and shows Start once VM reaches Stopped', async () => {
    let state = st('Running')
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(state)])),
      http.post('*/v1/tenant/vms/vm-1/stop', () => { state = st('Stopped'); return HttpResponse.json(null, { status: 202 }) }),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /^stop$/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /stopping/i })).not.toBeInTheDocument()
  })

  // A VM stopped from inside its guest is simply Stopped: Start is offered (a new request), not a "Starting…" that
  // would wait forever, and nothing says what was asked before.
  it('shows a VM stopped from inside its guest as Stopped, with Start offered', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm({ ...st('Stopped'), ipAddress: null })])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Stopped')).toBeInTheDocument()
    expect(screen.queryByText(/requested/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^start$/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /starting/i })).not.toBeInTheDocument()
  })

  // A delete in flight: Deleting on the badge, and Delete not offered again.
  it('shows a waiting delete as Deleting and does not offer Delete again', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Deleting'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getByText('Deleting')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeDisabled()
  })

  // A snapshot create or revert running: the badge says Snapshotting, a waiting-style note stands in for the actions,
  // and Delete is not offered (the server answers VM_INVALID_STATUS).
  it('shows a VM being snapshotted as Snapshotting and does not offer Delete', async () => {
    server.use(http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Snapshotting'))])))
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('web-01')).toBeInTheDocument())
    expect(screen.getAllByText('Snapshotting').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /^stop$/i })).not.toBeInTheDocument()
  })

  // UI-T7 — VM_INVALID_STATUS surfaces toast, pending does not hang
  it('shows error toast when stop rejected with VM_INVALID_STATUS', async () => {
    server.use(
      http.get('*/v1/tenant/vms', () => HttpResponse.json([vm(st('Running'))])),
      http.post('*/v1/tenant/vms/vm-1/stop', () => HttpResponse.json({ code: 'VM_INVALID_STATUS' }, { status: 422 })),
    )
    renderWithProviders(<MemoryRouter><VmListPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /^stop$/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('VM is not in a valid state for this action'))
    expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument()
  })
})
