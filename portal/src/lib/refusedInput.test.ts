import { describe, expect, it } from 'vitest'
import { en } from '@/i18n/en'
import { vi } from '@/i18n/vi'
import { refusedInputText } from './refusedInput'

const gate = "'name' must not contain an SQL keyword, such as select or drop, as a word of its own."
const answer = (code: string, title?: string) => ({ response: { status: 400, data: { status: 400, code, title } } })

describe('refusedInputText', () => {
  it("puts the server's sentence after the portal's, in the page's language", () => {
    expect(refusedInputText(answer('VALIDATION_ERROR', gate), en)).toBe(`The request was refused: ${gate}`)
    expect(refusedInputText(answer('VALIDATION_ERROR', gate), vi)).toBe(`Yêu cầu bị từ chối: ${gate}`)
  })

  it.each([
    ['another validation error', answer('VALIDATION_ERROR', "'Name' must not be empty.")],
    ['no sentence', answer('VALIDATION_ERROR')],
    ['another code', answer('NETWORK_NAME_TAKEN', gate)],
    ['no answer', new Error('Network Error')],
  ])('leaves %s to the form', (_, err) => {
    expect(refusedInputText(err, en)).toBeNull()
  })
})
