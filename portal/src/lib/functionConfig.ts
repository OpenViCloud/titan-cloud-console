// The configuration of one function version as the form holds it, and the JSON the upload's `config` part takes
// (titan-ops features/ovc-function/design.md#function-limits, #function-env, #function-secrets). The checks are a cheap
// subset of the server's (names, reserved names, handler shape, timeout range, five schedule fields), so a mistake is
// named before 50 MiB go up; the server still has the last word.

export const MAX_ZIP_BYTES = 50 * 1024 * 1024
// The four sizes a function takes; the form lists what GET /v1/function-sizes sends and falls back to these
// while it loads (titan-ops features/ovc-function/design.md#function-billing).
export const MEMORY_SIZES_MIB = [256, 512, 1024, 2048]
export const MIN_TIMEOUT_SECONDS = 15
// A call through the internet is cut at about 100 seconds, so the URL's timeout stops at 60; a run of the schedule has its own
// timeout, up to 300 (titan-ops features/ovc-function/design.md#function-limits).
export const MAX_TIMEOUT_SECONDS = 60
export const MAX_CRON_TIMEOUT_SECONDS = 300
export const DEFAULT_MEMORY_MIB = 256
export const DEFAULT_TIMEOUT_SECONDS = 30
// Instances a version keeps running at least (0 = none, the function may idle) and lets run at most; the minimum is
// always below the maximum. A tenant's minimums together are capped by the server, which the form cannot see.
export const MIN_INSTANCES = 0
export const MAX_MIN_INSTANCES = 9
export const MIN_MAX_INSTANCES = 1
export const MAX_INSTANCES = 10
export const DEFAULT_MIN_INSTANCES = 0
export const DEFAULT_MAX_INSTANCES = 10

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const ENV_NAME_MAX = 128
const HANDLER = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/
const HANDLER_MAX = 128
const SCHEDULE_FIELD = /^[0-9*,/-]+$/

export interface EnvRow {
  name: string
  value: string
}

export interface SecretRow {
  envName: string
  secret: string
  // 'latest', or the number of one version of the secret.
  version: string
}

export interface ConfigDraft {
  runtime: string
  handler: string
  memoryMiB: number
  timeoutSeconds: number
  // How long one run of the schedule may last; null leaves it out, and the server takes timeoutSeconds. Only with a schedule.
  cronTimeoutSeconds: number | null
  minInstances: number
  maxInstances: number
  env: EnvRow[]
  secrets: SecretRow[]
  schedule: string
}

export const EMPTY_DRAFT: ConfigDraft = {
  runtime: '',
  handler: '',
  memoryMiB: DEFAULT_MEMORY_MIB,
  timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  cronTimeoutSeconds: null,
  minInstances: DEFAULT_MIN_INSTANCES,
  maxInstances: DEFAULT_MAX_INSTANCES,
  env: [],
  secrets: [],
  schedule: '',
}

/** Go takes no handler: its `bootstrap` is the function. */
export function takesHandler(runtime: string): boolean {
  return runtime !== 'go'
}

export function isReservedEnvName(name: string): boolean {
  return name.startsWith('TITAN_') || name === 'PORT' || name === 'K_SERVICE' || name === 'K_REVISION' || name === 'K_CONFIGURATION'
}

export type ConfigProblem =
  | { kind: 'runtimeRequired' }
  | { kind: 'handlerRequired' }
  | { kind: 'handlerInvalid' }
  | { kind: 'timeoutInvalid' }
  | { kind: 'cronTimeoutInvalid' }
  | { kind: 'instancesInvalid' }
  | { kind: 'envNameInvalid'; name: string }
  | { kind: 'envNameReserved'; name: string }
  | { kind: 'envNameDuplicate'; name: string }
  | { kind: 'secretIncomplete' }
  | { kind: 'scheduleInvalid' }

function isSchedule(text: string): boolean {
  const fields = text.trim().split(/\s+/)
  return fields.length === 5 && fields.every(field => SCHEDULE_FIELD.test(field))
}

/** The first thing wrong with the draft, or null. */
export function firstProblem(draft: ConfigDraft): ConfigProblem | null {
  if (draft.runtime === '') {
    return { kind: 'runtimeRequired' }
  }
  if (takesHandler(draft.runtime)) {
    if (draft.handler.trim() === '') {
      return { kind: 'handlerRequired' }
    }
    if (draft.handler.trim().length > HANDLER_MAX || !HANDLER.test(draft.handler.trim())) {
      return { kind: 'handlerInvalid' }
    }
  }
  if (!Number.isInteger(draft.timeoutSeconds) || draft.timeoutSeconds < MIN_TIMEOUT_SECONDS || draft.timeoutSeconds > MAX_TIMEOUT_SECONDS) {
    return { kind: 'timeoutInvalid' }
  }
  const cron = draft.cronTimeoutSeconds
  if (draft.schedule.trim() !== '' && cron !== null && (!Number.isInteger(cron) || cron < MIN_TIMEOUT_SECONDS || cron > MAX_CRON_TIMEOUT_SECONDS)) {
    return { kind: 'cronTimeoutInvalid' }
  }
  if (
    !Number.isInteger(draft.minInstances) || draft.minInstances < MIN_INSTANCES || draft.minInstances > MAX_MIN_INSTANCES ||
    !Number.isInteger(draft.maxInstances) || draft.maxInstances < MIN_MAX_INSTANCES || draft.maxInstances > MAX_INSTANCES ||
    draft.minInstances >= draft.maxInstances
  ) {
    return { kind: 'instancesInvalid' }
  }
  const seen = new Set<string>()
  const names = [...draft.env.map(row => row.name.trim()), ...draft.secrets.map(row => row.envName.trim())]
  for (const name of names) {
    if (name.length === 0 || name.length > ENV_NAME_MAX || !ENV_NAME.test(name)) {
      return { kind: 'envNameInvalid', name }
    }
    if (isReservedEnvName(name)) {
      return { kind: 'envNameReserved', name }
    }
    if (seen.has(name)) {
      return { kind: 'envNameDuplicate', name }
    }
    seen.add(name)
  }
  if (draft.secrets.some(row => row.secret === '')) {
    return { kind: 'secretIncomplete' }
  }
  if (draft.schedule.trim() !== '' && !isSchedule(draft.schedule)) {
    return { kind: 'scheduleInvalid' }
  }
  return null
}

/** The `config` part of the upload. Empty parts are left out: absent means none. */
export function toUploadConfig(draft: ConfigDraft): Record<string, unknown> {
  const config: Record<string, unknown> = {
    runtime: draft.runtime,
    memoryMiB: draft.memoryMiB,
    timeoutSeconds: draft.timeoutSeconds,
    minInstances: draft.minInstances,
    maxInstances: draft.maxInstances,
  }
  if (takesHandler(draft.runtime)) {
    config.handler = draft.handler.trim()
  }
  if (draft.env.length > 0) {
    config.env = Object.fromEntries(draft.env.map(row => [row.name.trim(), row.value]))
  }
  if (draft.secrets.length > 0) {
    config.secrets = Object.fromEntries(draft.secrets.map(row => [
      row.envName.trim(),
      { secret: row.secret, version: row.version === 'latest' ? 'latest' : Number(row.version) },
    ]))
  }
  if (draft.schedule.trim() !== '') {
    config.schedule = draft.schedule.trim().split(/\s+/).join(' ')
    if (draft.cronTimeoutSeconds !== null) {
      config.cronTimeoutSeconds = draft.cronTimeoutSeconds
    }
  }
  return config
}

/**
 * The size a stored memory is offered as: itself when it is one of the sizes, else the smallest size that holds it (a
 * version made before the sizes, or at the dropped 128 MiB, may hold another memory), so the form never shows one size and
 * sends another.
 */
export function sizeFor(memoryMiB: number): number {
  // A memory that is no number (a malformed answer) is the default size, not the largest and dearest one.
  if (!Number.isFinite(memoryMiB)) return DEFAULT_MEMORY_MIB
  return MEMORY_SIZES_MIB.find(size => size >= memoryMiB) ?? MEMORY_SIZES_MIB[MEMORY_SIZES_MIB.length - 1]
}

/**
 * A new version starts from what the latest one holds, each secret at Latest: a new version is how a function gets a
 * secret's new value (titan-ops features/ovc-function/design.md#function-secrets), so keeping the old number would hide it.
 */
export function draftFromVersion(version: {
  runtime: string
  handler: string | null
  memoryMiB: number
  timeoutSeconds: number
  cronTimeoutSeconds: number
  minInstances: number
  maxInstances: number
  env: Record<string, string>
  secrets: Record<string, { secret: string; version: number }>
  schedule: string | null
}): ConfigDraft {
  // A version made before the URL's timeout stopped at 60 may hold more: the form shows the most it takes, so it never shows a
  // timeout it would refuse. A cron timeout that is the timeout's own is left unset, as the server would take it; a version
  // that has no schedule has none.
  const timeoutSeconds = Math.min(version.timeoutSeconds, MAX_TIMEOUT_SECONDS)
  // A control plane that does not send the numbers yet (a version read from one older than the form) gets the defaults, not undefined.
  const cronTimeout = version.cronTimeoutSeconds ?? version.timeoutSeconds
  return {
    runtime: version.runtime,
    handler: version.handler ?? '',
    memoryMiB: sizeFor(version.memoryMiB),
    timeoutSeconds,
    cronTimeoutSeconds: version.schedule !== null && cronTimeout !== timeoutSeconds ? cronTimeout : null,
    minInstances: version.minInstances ?? DEFAULT_MIN_INSTANCES,
    maxInstances: version.maxInstances ?? DEFAULT_MAX_INSTANCES,
    env: Object.entries(version.env).map(([name, value]) => ({ name, value })),
    secrets: Object.entries(version.secrets).map(([envName, ref]) => ({ envName, secret: ref.secret, version: 'latest' })),
    schedule: version.schedule ?? '',
  }
}
