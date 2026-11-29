import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useIdempotencyKey } from '@/lib/idempotency'
import { useTenant } from '@/contexts/TenantContext'

// A tenant's function secrets (titan-ops features/ovc-function/design.md#function-secrets). The API never returns a
// value, and the portal keeps none: the two mutations that carry one have gcTime 0, so React Query drops them (and the value
// in their variables) as soon as no form observes them, and the form clears its field once the server answered.
export interface FunctionSecret {
  name: string
  createdAt: string
  latestVersion: number
  versions: { version: number; createdAt: string }[]
  usedBy: {
    functionId: string
    functionName: string
    versionId: string
    versionNumber: number
    secretVersion: number
    running: boolean
  }[]
}

export function useFunctionSecrets() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-secrets', tenantId],
    queryFn: () => api.get<FunctionSecret[]>('/v1/tenant/function-secrets').then(r => r.data),
    enabled: !!tenantId,
  })
}

export function useCreateFunctionSecret() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  const withKey = useIdempotencyKey()
  return useMutation({
    mutationFn: (req: { name: string; value: string }) =>
      withKey(headers => api.post<{ version: number }>('/v1/tenant/function-secrets', req, { headers }).then(r => r.data)),
    gcTime: 0,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['function-secrets', tenantId] }),
  })
}

/** A new value is a new version; functions keep the version they were deployed with. */
export function useAddFunctionSecretVersion() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  const withKey = useIdempotencyKey()
  return useMutation({
    mutationFn: ({ name, value }: { name: string; value: string }) =>
      withKey(headers => api.post<{ version: number }>(`/v1/tenant/function-secrets/${encodeURIComponent(name)}/versions`,
        { value }, { headers }).then(r => r.data)),
    gcTime: 0,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['function-secrets', tenantId] }),
  })
}

export function useDeleteFunctionSecret() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => api.delete(`/v1/tenant/function-secrets/${encodeURIComponent(name)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['function-secrets', tenantId] }),
  })
}
