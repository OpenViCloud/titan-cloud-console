import type { AxiosError } from 'axios'
import type { Messages } from '@/i18n/en'

// The server's refusal of a function request, in words (titan-ops features/ovc-function/design.md#function-aggregate).
// FUNCTION_CODE_INVALID's message is the zip inspector's, written for the customer; VALIDATION_ERROR's names the field in
// the API's words. Both follow the portal's own sentence, so the customer sees what to fix. `step` tells the runtime
// refusal of an upload (no longer takes versions) from a deploy's (its runtime not available on the function's cluster, or
// its image missing from the registry). `keep` is an upload with no zip, the code of an earlier version taken instead: the
// zip was not sent, so a refusal of the code, or a store that cannot handle it, is worded about that version's code.
export function functionErrorText(err: unknown, t: Messages, step: 'upload' | 'deploy' | 'keep' = 'upload'): string {
  const res = (err as AxiosError<{ code?: string; title?: string }>).response
  if (res === undefined) {
    return t.functionErrors.generic
  }
  const body = res.data ?? undefined
  const code = body?.code
  const detail = typeof body?.title === 'string' && body.title !== '' ? body.title : null
  const withDetail = (text: string) => (detail === null ? text : `${text}: ${detail}`)
  switch (code) {
    case 'FUNCTION_CODE_INVALID':
      return withDetail(step === 'keep' ? t.functionErrors.keptCodeInvalid : t.functionErrors.codeInvalid)
    case 'FUNCTION_CODE_TOO_LARGE':
      return t.functionErrors.codeTooLarge
    case 'FUNCTION_RUNTIME_NOT_USABLE':
      return step === 'deploy' ? t.functionErrors.runtimeNotReady : t.functionErrors.runtimeNotUsable
    case 'FUNCTION_VERSION_NOT_FOUND':
      return t.functionErrors.versionGone
    case 'FUNCTION_QUOTA_EXCEEDED':
      return t.functionErrors.quotaExceeded
    case 'FUNCTION_INSTANCE_QUOTA_EXCEEDED':
      return withDetail(t.functionErrors.instanceQuotaExceeded)
    case 'FUNCTION_SECRET_NOT_FOUND':
      return t.functionErrors.secretNotFound
    case 'FUNCTION_ARTIFACT_UNAVAILABLE':
      return step === 'keep' ? t.functionErrors.keptCodeUnavailable : t.functionErrors.artifactUnavailable
    case 'CLUSTER_NOT_FOUND':
      return t.functionErrors.clusterGone
    case 'INVALID_STATUS':
      return t.functionErrors.invalidStatus
    case 'TENANT_SUSPENDED':
      return t.functionErrors.tenantSuspended
    case 'VALIDATION_ERROR':
    case 'INVALID_FUNCTION_NAME':
      return withDetail(t.functionErrors.invalid)
    default:
      return t.functionErrors.generic
  }
}

// A refused hostname add (titan-ops docs/features/ovc-function/design.md#function-custom-domain). INVALID_STATUS here is a
// function never deployed or being deleted, not a busy one, so it has its own sentence; any other answer reads as above.
export function functionHostnameErrorText(err: unknown, t: Messages): string {
  switch ((err as AxiosError<{ code?: string }>).response?.data?.code) {
    case 'INVALID_FUNCTION_HOSTNAME':
      return t.functionDomains.invalid
    case 'FUNCTION_HOSTNAME_QUOTA_EXCEEDED':
      return t.functionDomains.quotaExceeded
    case 'FUNCTION_HOSTNAME_TAKEN':
      return t.functionDomains.taken
    case 'INVALID_STATUS':
      return t.functionDomains.notDeployed
    default:
      return functionErrorText(err, t)
  }
}
