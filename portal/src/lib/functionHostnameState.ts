// A custom hostname of a function has one status, as the server sends it
// (titan-ops features/ovc-function/design.md#function-custom-domain):
//   Creating · Deleting   — a command waits
//   WaitingForDns         — Cloudflare does not see the CNAME yet
//   WaitingForCertificate — the CNAME is seen, the certificate is not issued yet
//   Unknown               — the last command ended without the worker reading the hostname
//   Active · NotFound · Failed — settled; Deleted is never listed
// The two waits on the customer's DNS refresh too: the worker's reconciler moves them on without any click. So does
// Unknown, which the reconciler replaces once it reads the hostname.

import type { BadgeProps } from '@/components/ui/badge'
import { POLL_MS } from '@/hooks/pollUntilSettled'

function isCommandWaiting(row: { status: string }): boolean {
  return row.status === 'Creating' || row.status === 'Deleting'
}

function isMoving(row: { status: string }): boolean {
  return isCommandWaiting(row) || row.status === 'WaitingForDns' || row.status === 'WaitingForCertificate' || row.status === 'Unknown'
}

export const functionHostnameStateVariant: Record<string, BadgeProps['variant']> = {
  Active: 'success',
  Creating: 'blue',
  Deleting: 'warning',
  WaitingForDns: 'warning',
  WaitingForCertificate: 'warning',
  Unknown: 'gray',
  NotFound: 'destructive',
  Failed: 'destructive',
}

/** The server refuses to delete a hostname still being added; a delete already waiting is not asked twice. */
export function canDeleteFunctionHostname(row: { status: string }): boolean {
  return !isCommandWaiting(row)
}

/** Why the last request gave up, while nothing waits. Server text, shown as sent. */
export function functionHostnameFailureNote(row: { status: string; requestFailureReason: string | null }): string | null {
  return isCommandWaiting(row) ? null : row.requestFailureReason
}

/** React Query `refetchInterval`: refresh while any hostname still moves, then stop. */
export function pollWhileFunctionHostnamesWait(rows: readonly { status: string }[] | undefined): number | false {
  if (rows === undefined) {
    return false
  }
  return rows.some(isMoving) ? POLL_MS : false
}
