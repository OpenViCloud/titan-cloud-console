import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useTenant } from '@/contexts/TenantContext'

export interface VmCostSummary {
  vmId: string
  vmName: string
  totalCost: number
}

// One function at one size in the month, named as the usage record names it ("api (256 MiB)").
export interface FunctionCostSummary {
  resourceId: string
  name: string
  totalCost: number
}

export interface BillingSummary {
  month: string
  totalCost: number
  currency: string
  perVm: VmCostSummary[]
  // Absent from a control plane that bills no function.
  functionCost?: number
  perFunction?: FunctionCostSummary[]
}

export function useBillingSummary(month: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['billing-summary', tenantId, month],
    queryFn: () =>
      api
        .get<BillingSummary>(`/v1/tenant/billing/summary`, {
          params: { month },
        })
        .then(r => r.data),
    enabled: !!tenantId,
  })
}
