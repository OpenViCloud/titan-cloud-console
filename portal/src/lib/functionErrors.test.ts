import { describe, expect, it } from 'vitest'
import { en } from '@/i18n/en'
import { vi } from '@/i18n/vi'
import { functionErrorText } from './functionErrors'

// What the server answers when it refuses a function request: the shape axios hands to a catch.
const refused = (code: string, title = '') => ({ response: { status: 400, data: { code, title } } })

describe('functionErrorText', () => {
  it('words the zip that was too large, without the server title', () => {
    expect(functionErrorText(refused('FUNCTION_CODE_TOO_LARGE', 'the title'), en)).toBe('The zip is over 50 MiB')
  })

  it('words a secret the version reads that no longer exists', () => {
    expect(functionErrorText(refused('FUNCTION_SECRET_NOT_FOUND'), en)).toBe('A secret this version reads no longer exists')
  })

  it('words a code store that did not answer, and in keep mode the code of that version', () => {
    expect(functionErrorText(refused('FUNCTION_ARTIFACT_UNAVAILABLE'), en)).toBe('The code store is not available right now. Please try again.')
    expect(functionErrorText(refused('FUNCTION_ARTIFACT_UNAVAILABLE'), en, 'keep')).toBe('The code of that version could not be handled right now. Please try again.')
  })

  it('words a location that is gone', () => {
    expect(functionErrorText(refused('CLUSTER_NOT_FOUND'), en)).toBe('This location is no longer available')
  })

  it('words a refused request and appends what the server said, for VALIDATION_ERROR and a bad name', () => {
    expect(functionErrorText(refused('VALIDATION_ERROR', "'memoryMiB' is one of 256, 512, 1024, 2048."), en)).toBe("The request was refused: 'memoryMiB' is one of 256, 512, 1024, 2048.")
    expect(functionErrorText(refused('INVALID_FUNCTION_NAME', 'bad name'), en)).toBe('The request was refused: bad name')
    expect(functionErrorText(refused('VALIDATION_ERROR'), en)).toBe('The request was refused')
  })

  it('says of a refused code that it is the zip, or in keep mode the code of the version', () => {
    expect(functionErrorText(refused('FUNCTION_CODE_INVALID', 'no bootstrap'), en)).toBe('The zip was refused: no bootstrap')
    expect(functionErrorText(refused('FUNCTION_CODE_INVALID', 'no bootstrap'), en, 'keep')).toBe('The code of that version does not fit this runtime or handler: no bootstrap')
  })

  it('tells the runtime a new version cannot use from the runtime a deploy cannot reach', () => {
    expect(functionErrorText(refused('FUNCTION_RUNTIME_NOT_USABLE'), en, 'upload')).toBe(en.functionErrors.runtimeNotUsable)
    expect(functionErrorText(refused('FUNCTION_RUNTIME_NOT_USABLE'), en, 'deploy')).toBe(en.functionErrors.runtimeNotReady)
  })

  it('words the ceiling on instances kept running and appends the server sentence with its number', () => {
    const sentence = "The tenant's functions would keep 11 instances running; the most is 10."
    expect(functionErrorText(refused('FUNCTION_INSTANCE_QUOTA_EXCEEDED', sentence), en))
      .toBe(`Too many instances kept running across your functions: ${sentence}`)
    expect(functionErrorText(refused('FUNCTION_INSTANCE_QUOTA_EXCEEDED', sentence), en, 'deploy'))
      .toBe(`Too many instances kept running across your functions: ${sentence}`)
    expect(functionErrorText(refused('FUNCTION_INSTANCE_QUOTA_EXCEEDED'), en)).toBe('Too many instances kept running across your functions')
  })

  it('falls back to the generic sentence for an answer it does not know, or none at all', () => {
    expect(functionErrorText(refused('SOMETHING_ELSE'), en)).toBe(en.functionErrors.generic)
    expect(functionErrorText(new Error('network'), en)).toBe(en.functionErrors.generic)
  })

  it('reads in Vietnamese', () => {
    expect(functionErrorText(refused('FUNCTION_CODE_TOO_LARGE'), vi)).toBe('File zip lớn hơn 50 MiB')
    expect(functionErrorText(refused('FUNCTION_ARTIFACT_UNAVAILABLE'), vi, 'keep')).toBe('Chưa xử lý được code của phiên bản đó. Hãy thử lại.')
    expect(functionErrorText(refused('FUNCTION_INSTANCE_QUOTA_EXCEEDED', 'would keep 11; the most is 10.'), vi))
      .toBe('Tổng số instance giữ chạy của các function vượt giới hạn: would keep 11; the most is 10.')
  })
})
