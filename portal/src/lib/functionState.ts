// A function has one status, as the server sends it (titan-ops features/ovc-function/design.md#function-aggregate):
//   Inactive  — no version runs yet: just created, or every deploy so far failed
//   Deploying — a deploy waits on its command
//   Active    — a version runs
//   Deleting  — a delete waits on its command
//   NotFound  — a version ran, the cluster no longer shows it (deploy again to bring it back)
//   Deleted   — gone (not listed)
// requestFailureReason is the fixed text of the last request whose command gave up. The buttons mirror the aggregate's
// rules (Function.Deploy, Function.Delete), so the server's 422 is never the first thing a customer reads.

import type { BadgeProps } from '@/components/ui/badge'
import { POLL_MS } from '@/hooks/pollUntilSettled'

export interface FunctionStateFields {
  // A string, not a union: a status this portal was not taught still renders, and offers nothing to click.
  status: string
  runningVersionId: string | null
  deployingVersionId: string | null
}

/** A request waits on its command: the list keeps refreshing and the badge names the move. */
export function isFunctionWaiting(fn: { status: string }): boolean {
  return fn.status === 'Deploying' || fn.status === 'Deleting'
}

export const functionStateVariant: Record<string, BadgeProps['variant']> = {
  Active: 'success',
  Deploying: 'warning',
  Deleting: 'warning',
  Inactive: 'gray',
  NotFound: 'destructive',
}

/** Function.Deploy: nothing waits, the function is not going, and the version is not the one already running. */
export function canDeployVersion(fn: FunctionStateFields, versionId: string): boolean {
  if (fn.status !== 'Inactive' && fn.status !== 'Active' && fn.status !== 'NotFound') {
    return false
  }
  return !(fn.status === 'Active' && fn.runningVersionId === versionId)
}

/** Function.Delete: refused while a deploy waits; a delete that already waits is not asked twice. */
export function canDeleteFunction(fn: { status: string }): boolean {
  return fn.status === 'Inactive' || fn.status === 'Active' || fn.status === 'NotFound'
}

/** Why the last request gave up, while nothing waits. Server text, shown as sent. */
export function functionFailureNote(fn: { status: string; requestFailureReason: string | null }): string | null {
  return isFunctionWaiting(fn) ? null : fn.requestFailureReason
}

/** React Query `refetchInterval`: refresh while any function has a request waiting, then stop. */
export function pollWhileFunctionWaits(rows: readonly { status: string }[] | undefined): number | false {
  if (rows === undefined) {
    return false
  }
  return rows.some(isFunctionWaiting) ? POLL_MS : false
}
