import type { AxiosError } from 'axios'
import type { Messages } from '@/i18n/en'

// The control plane's input gate refuses a text with a character or a word it does not take, in a sentence that names the
// field and what it may not contain (titan-ops architecture/http-contract.md#input-gate). Only that sentence tells the
// customer what to change, so it follows the portal's own; null for any other answer, which keeps the form's own words.
const GATE_SENTENCE = /^'[^']+' must not contain /

export function refusedInputText(err: unknown, t: Messages): string | null {
  const body = (err as AxiosError<{ code?: string; title?: string }>).response?.data
  if (body?.code !== 'VALIDATION_ERROR' || body.title === undefined || !GATE_SENTENCE.test(body.title)) {
    return null
  }
  return `${t.common.refused}: ${body.title}`
}
