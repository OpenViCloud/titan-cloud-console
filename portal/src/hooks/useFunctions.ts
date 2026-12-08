import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useIdempotencyKey } from '@/lib/idempotency'
import { useTenant } from '@/contexts/TenantContext'
import { pollWhileFunctionWaits } from '@/lib/functionState'

// OVC Function (titan-ops features/ovc-function/design.md#function-aggregate). `CloudFunction`, not `Function`: the
// global name is taken.
export interface CloudFunction {
  id: string
  name: string
  clusterId: string
  status: string
  url: string | null
  runningVersionId: string | null
  deployingVersionId: string | null
  requestFailureReason: string | null
  requestFailedAt: string | null
  createdAt: string
}

export interface FunctionVersion {
  id: string
  number: number
  runtime: string
  handler: string | null
  memoryMiB: number
  timeoutSeconds: number
  // How long one run of the schedule may last; the timeout's value when the version named none.
  cronTimeoutSeconds: number
  minInstances: number
  maxInstances: number
  codeSha256: string
  codeBytes: number
  env: Record<string, string>
  // Variable name → the secret and the version pinned at upload; never a value.
  secrets: Record<string, { secret: string; version: number }>
  schedule: string | null
  createdAt: string
}

export interface FunctionLogLine {
  time: string
  versionId: string | null
  // stdout, stderr, or titan (a line the platform writes, such as a cron run stopped at its timeout).
  stream: string
  message: string
}

export interface FunctionCluster {
  id: string
  name: string
}

export interface FunctionRuntime {
  name: string
  supportEndsOn: string | null
}

// The catalog changes only with the platform's configuration.
const CATALOG_STALE_MS = 5 * 60 * 1000
// 50 MiB at a slow uplink: the upload's own limit, not the default of the client.
const UPLOAD_TIMEOUT_MS = 15 * 60 * 1000

/** Empty on a host with no function cluster: the portal then hides Functions. */
export function useFunctionClusters() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-clusters', tenantId],
    queryFn: () => api.get<FunctionCluster[]>('/v1/function-clusters').then(r => r.data),
    enabled: !!tenantId,
    staleTime: CATALOG_STALE_MS,
  })
}

export interface FunctionSize {
  memoryMiB: number
  cpuMillicores: number
  // VND for each hour an instance of this size is alive (titan-ops features/ovc-function/design.md#function-billing).
  pricePerHour: number
}

/** The sizes a function takes, with what an hour of a live instance costs. */
export function useFunctionSizes() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-sizes', tenantId],
    queryFn: () => api.get<FunctionSize[]>('/v1/function-sizes').then(r => r.data),
    enabled: !!tenantId,
    staleTime: CATALOG_STALE_MS,
  })
}

/** The runtimes a new version may be packed on today. */
export function useFunctionRuntimes() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-runtimes', tenantId],
    queryFn: () => api.get<FunctionRuntime[]>('/v1/function-runtimes').then(r => r.data),
    enabled: !!tenantId,
    staleTime: CATALOG_STALE_MS,
  })
}

export function useFunctions() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['functions', tenantId],
    queryFn: () => api.get<CloudFunction[]>('/v1/tenant/functions').then(r => r.data),
    enabled: !!tenantId,
    // A deploy or a delete waits on the function cluster's worker: refresh until it settles.
    refetchInterval: q => pollWhileFunctionWaits(q.state.data),
  })
}

export function useFunctionVersions(functionId: string | undefined) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-versions', tenantId, functionId],
    queryFn: () => api.get<FunctionVersion[]>(`/v1/tenant/functions/${functionId}/versions`).then(r => r.data),
    enabled: !!tenantId && !!functionId,
  })
}

export const LOG_WINDOWS_MINUTES = [15, 60, 24 * 60, 7 * 24 * 60] as const
export type LogWindowMinutes = (typeof LOG_WINDOWS_MINUTES)[number]
const LOG_LIMIT = 500

/** The lines of the last `windowMinutes`, newest first. `since` is taken when the query runs, so a refresh moves it. */
export function useFunctionLogs(functionId: string, windowMinutes: LogWindowMinutes) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ['function-logs', tenantId, functionId, windowMinutes],
    queryFn: () => {
      const since = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString()
      return api.get<FunctionLogLine[]>(`/v1/tenant/functions/${functionId}/logs`, { params: { since, limit: LOG_LIMIT } })
        .then(r => r.data)
    },
    enabled: !!tenantId,
    // A store that is down answers 503 every time: asking again at once only delays the message.
    retry: false,
  })
}

export function useCreateFunction() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  const withKey = useIdempotencyKey() // titan-ops architecture/http-contract.md#idempotency-key: one key per submission
  return useMutation({
    mutationFn: (req: { name: string; clusterId: string }) =>
      withKey(headers => api.post<{ functionId: string }>('/v1/tenant/functions', req, { headers }).then(r => r.data)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['functions', tenantId] }),
  })
}

export interface UploadFunctionVersionRequest {
  functionId: string
  config: Record<string, unknown>
  // Absent: `config` names the version to take the code from (`fromVersionId`) and the form has no `code` part.
  code?: File
}

/**
 * One version: the form's `config` part as JSON and the zip as `code` (titan-ops features/ovc-function/design.md#code-storage),
 * or `config` alone with `fromVersionId` (titan-ops features/ovc-function/design.md#function-versions).
 */
export function useUploadFunctionVersion() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  const withKey = useIdempotencyKey()
  return useMutation({
    mutationFn: ({ functionId, config, code }: UploadFunctionVersionRequest) => {
      const form = new FormData()
      form.append('config', new Blob([JSON.stringify(config)], { type: 'application/json' }))
      if (code !== undefined) {
        form.append('code', code, code.name)
      }
      // No Content-Type here: the browser writes multipart/form-data with its boundary.
      return withKey(headers => api.post<{ versionId: string }>(`/v1/tenant/functions/${functionId}/versions`, form,
        { headers, timeout: UPLOAD_TIMEOUT_MS }).then(r => r.data))
    },
    onSuccess: (_, { functionId }) => qc.invalidateQueries({ queryKey: ['function-versions', tenantId, functionId] }),
  })
}

/** Deploy one version: the first deploy, a new version, or an older one to go back to. 202, no body. */
export function useDeployFunction() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ functionId, versionId }: { functionId: string; versionId: string }) =>
      api.post(`/v1/tenant/functions/${functionId}/deploy`, { versionId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['functions', tenantId] }),
  })
}

export function useDeleteFunction() {
  const { tenantId } = useTenant()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (functionId: string) => api.delete(`/v1/tenant/functions/${functionId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['functions', tenantId] }),
  })
}
