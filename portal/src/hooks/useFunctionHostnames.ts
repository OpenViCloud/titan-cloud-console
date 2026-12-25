import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useIdempotencyKey } from '@/lib/idempotency'
import { useTenant } from '@/contexts/TenantContext'
import { pollWhileFunctionHostnamesWait } from '@/lib/functionHostnameState'

// A customer's own hostname on a function (titan-ops docs/features/ovc-function/design.md#function-custom-domain).
export interface FunctionHostname {
  id: string
  // Lower-case, no trailing dot: the server stores it so.
  hostname: string
  status: string
  // The name the customer's CNAME points at; null while the platform has no function domain.
  cnameTarget: string | null
  requestFailureReason: string | null
  requestFailedAt: string | null
  createdAt: string
}

/** Every hostname of the function but the deleted ones, oldest first. */
export function useFunctionHostnames(functionId: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-hostnames', tenantId, functionId],
    queryFn: () => api.get<FunctionHostname[]>(`/v1/tenant/functions/${functionId}/hostnames`).then(r => r.data),
    enabled: !!tenantId,
    refetchInterval: q => pollWhileFunctionHostnamesWait(q.state.data),
  })
}

export function useAddFunctionHostname(functionId: string) {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  const withKey = useIdempotencyKey() // titan-ops architecture/http-contract.md#idempotency-key: one key per submission
  return useMutation({
    mutationFn: (hostname: string) =>
      withKey(headers => api.post<{ hostnameId: string }>(`/v1/tenant/functions/${functionId}/hostnames`, { hostname }, { headers })
        .then(r => r.data)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['function-hostnames', tenantId, functionId] }),
  })
}

/** 202, no body: the hostname shows as Deleting until the worker removes it. */
export function useDeleteFunctionHostname(functionId: string) {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (hostnameId: string) => api.delete(`/v1/tenant/functions/${functionId}/hostnames/${hostnameId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['function-hostnames', tenantId, functionId] }),
  })
}
