import type { AxiosError } from 'axios'
import type { Messages } from '@/i18n/en'

// The server's refusal of a function request, in words (titan-ops features/ovc-function/design.md#function-aggregate).
// FUNCTION_CODE_INVALID and VALIDATION_ERROR carry a message written for the customer (the zip inspector's and the
// config validator's), so it follows the portal's own sentence.
export function functionErrorText(err: unknown, t: Messages): string {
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
      return withDetail(t.functionErrors.codeInvalid)
    case 'FUNCTION_CODE_TOO_LARGE':
      return t.functionErrors.codeTooLarge
    case 'FUNCTION_RUNTIME_NOT_USABLE':
      return t.functionErrors.runtimeNotUsable
    case 'FUNCTION_QUOTA_EXCEEDED':
      return t.functionErrors.quotaExceeded
    case 'FUNCTION_SECRET_NOT_FOUND':
      return t.functionErrors.secretNotFound
    case 'FUNCTION_ARTIFACT_UNAVAILABLE':
      return t.functionErrors.artifactUnavailable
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
