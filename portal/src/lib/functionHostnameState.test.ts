import { describe, expect, it } from 'vitest'
import { POLL_MS } from '@/hooks/pollUntilSettled'
import { canDeleteFunctionHostname, functionHostnameFailureNote, pollWhileFunctionHostnamesWait } from './functionHostnameState'

describe('pollWhileFunctionHostnamesWait', () => {
  it.each(['Creating', 'Deleting', 'WaitingForDns', 'WaitingForCertificate'])('refreshes while a hostname is %s', status => {
    expect(pollWhileFunctionHostnamesWait([{ status: 'Active' }, { status }])).toBe(POLL_MS)
  })

  it('stops once every hostname has settled, and before the list is read', () => {
    expect(pollWhileFunctionHostnamesWait([{ status: 'Active' }, { status: 'Failed' }, { status: 'NotFound' }, { status: 'Unknown' }])).toBe(false)
    expect(pollWhileFunctionHostnamesWait([])).toBe(false)
    expect(pollWhileFunctionHostnamesWait(undefined)).toBe(false)
  })
})

describe('canDeleteFunctionHostname', () => {
  it.each([
    ['Active', true], ['WaitingForDns', true], ['WaitingForCertificate', true], ['Failed', true], ['NotFound', true], ['Unknown', true],
    ['Creating', false], ['Deleting', false],
  ])('status %s ⇒ %s', (status, can) => expect(canDeleteFunctionHostname({ status })).toBe(can))
})

describe('functionHostnameFailureNote', () => {
  it('gives the reason of a failed add, and none while a command waits', () => {
    expect(functionHostnameFailureNote({ status: 'Failed', requestFailureReason: 'The hostname could not be added.' })).toBe('The hostname could not be added.')
    expect(functionHostnameFailureNote({ status: 'Deleting', requestFailureReason: 'old' })).toBeNull()
    expect(functionHostnameFailureNote({ status: 'Active', requestFailureReason: null })).toBeNull()
  })
})
