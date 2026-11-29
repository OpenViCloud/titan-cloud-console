import { describe, expect, it } from 'vitest'
import { POLL_MS } from '@/hooks/pollUntilSettled'
import {
  canDeleteFunction, canDeployVersion, functionFailureNote, isFunctionWaiting, pollWhileFunctionWaits, type FunctionStateFields,
} from './functionState'

const active: FunctionStateFields = { status: 'Active', runningVersionId: 'v1', deployingVersionId: null }

describe('canDeployVersion', () => {
  it('lets a running function go to another version, not to the one it runs', () => {
    expect(canDeployVersion(active, 'v2')).toBe(true)
    expect(canDeployVersion(active, 'v1')).toBe(false)
  })

  it('lets a function that lost its Service deploy the version it ran, and a new function deploy its first', () => {
    expect(canDeployVersion({ ...active, status: 'NotFound' }, 'v1')).toBe(true)
    expect(canDeployVersion({ status: 'Inactive', runningVersionId: null, deployingVersionId: null }, 'v1')).toBe(true)
  })

  it.each(['Deploying', 'Deleting', 'Deleted', 'SomethingNew'])('offers nothing while the status is %s', status => {
    expect(canDeployVersion({ ...active, status }, 'v2')).toBe(false)
  })
})

describe('canDeleteFunction', () => {
  it.each([['Active', true], ['Inactive', true], ['NotFound', true], ['Deploying', false], ['Deleting', false], ['Deleted', false]])(
    'status %s ⇒ %s', (status, can) => expect(canDeleteFunction({ status })).toBe(can))
})

describe('polling', () => {
  it('refreshes while a deploy or a delete waits, then stops', () => {
    expect(pollWhileFunctionWaits([{ status: 'Active' }, { status: 'Deploying' }])).toBe(POLL_MS)
    expect(pollWhileFunctionWaits([{ status: 'Deleting' }])).toBe(POLL_MS)
    expect(pollWhileFunctionWaits([{ status: 'Active' }, { status: 'Inactive' }, { status: 'NotFound' }])).toBe(false)
    expect(pollWhileFunctionWaits(undefined)).toBe(false)
    expect(pollWhileFunctionWaits([])).toBe(false)
  })

  it('names a waiting status', () => {
    expect(isFunctionWaiting({ status: 'Deploying' })).toBe(true)
    expect(isFunctionWaiting({ status: 'Active' })).toBe(false)
  })
})

describe('functionFailureNote', () => {
  it('shows the reason while nothing waits, not while a new request does', () => {
    expect(functionFailureNote({ status: 'Inactive', requestFailureReason: 'The image could not be pulled.' })).toBe('The image could not be pulled.')
    expect(functionFailureNote({ status: 'Deploying', requestFailureReason: 'The image could not be pulled.' })).toBeNull()
    expect(functionFailureNote({ status: 'Active', requestFailureReason: null })).toBeNull()
  })
})
