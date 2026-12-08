import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MAX_INSTANCES, DEFAULT_MEMORY_MIB, DEFAULT_MIN_INSTANCES, DEFAULT_TIMEOUT_SECONDS, EMPTY_DRAFT, MAX_INSTANCES, MAX_MIN_INSTANCES,
  MEMORY_SIZES_MIB, MIN_INSTANCES, MIN_MAX_INSTANCES, draftFromVersion, sizeFor, firstProblem, takesHandler, toUploadConfig,
  type ConfigDraft,
} from './functionConfig'

const python: ConfigDraft = { ...EMPTY_DRAFT, runtime: 'python3.15', handler: 'main.handler' }

describe('firstProblem', () => {
  it('accepts a draft with a runtime and a handler', () => {
    expect(firstProblem(python)).toBeNull()
  })

  it('wants a runtime first, then a handler of the shape module.function', () => {
    expect(firstProblem(EMPTY_DRAFT)).toEqual({ kind: 'runtimeRequired' })
    expect(firstProblem({ ...python, handler: '' })).toEqual({ kind: 'handlerRequired' })
    expect(firstProblem({ ...python, handler: 'handler' })).toEqual({ kind: 'handlerInvalid' })
    expect(firstProblem({ ...python, handler: 'main.han-dler' })).toEqual({ kind: 'handlerInvalid' })
    expect(firstProblem({ ...python, handler: 'pkg.main.handler' })).toBeNull()
  })

  it('asks no handler of Go', () => {
    expect(takesHandler('go')).toBe(false)
    expect(takesHandler('python3.15')).toBe(true)
    expect(firstProblem({ ...EMPTY_DRAFT, runtime: 'go' })).toBeNull()
  })

  it('keeps the timeout between 15 and 60 whole seconds, with or without a schedule', () => {
    for (const schedule of ['', '0 * * * *']) {
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 0 })).toEqual({ kind: 'timeoutInvalid' })
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 14 })).toEqual({ kind: 'timeoutInvalid' })
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 15 })).toBeNull()
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 60 })).toBeNull()
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 61 })).toEqual({ kind: 'timeoutInvalid' })
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 1.5 })).toEqual({ kind: 'timeoutInvalid' })
      expect(firstProblem({ ...python, schedule, timeoutSeconds: 300 })).toEqual({ kind: 'timeoutInvalid' })
    }
  })

  it('keeps the run timeout of a schedule between 15 and 300 whole seconds, and ignores one with no schedule', () => {
    const scheduled = { ...python, schedule: '0 * * * *' }
    expect(firstProblem({ ...scheduled, cronTimeoutSeconds: null })).toBeNull()
    expect(firstProblem({ ...scheduled, cronTimeoutSeconds: 14 })).toEqual({ kind: 'cronTimeoutInvalid' })
    expect(firstProblem({ ...scheduled, cronTimeoutSeconds: 15 })).toBeNull()
    expect(firstProblem({ ...scheduled, cronTimeoutSeconds: 300 })).toBeNull()
    expect(firstProblem({ ...scheduled, cronTimeoutSeconds: 301 })).toEqual({ kind: 'cronTimeoutInvalid' })
    expect(firstProblem({ ...scheduled, cronTimeoutSeconds: 90.5 })).toEqual({ kind: 'cronTimeoutInvalid' })
    expect(firstProblem({ ...python, cronTimeoutSeconds: 301 })).toBeNull()
  })

  it('keeps the minimum instances 0 to 9, the maximum 1 to 10, whole numbers, the minimum below the maximum', () => {
    const invalid = { kind: 'instancesInvalid' }
    expect(firstProblem({ ...python, minInstances: 0, maxInstances: 10 })).toBeNull()
    expect(firstProblem({ ...python, minInstances: 9, maxInstances: 10 })).toBeNull()
    expect(firstProblem({ ...python, minInstances: 0, maxInstances: 1 })).toBeNull()
    expect(firstProblem({ ...python, minInstances: -1, maxInstances: 10 })).toEqual(invalid)
    expect(firstProblem({ ...python, minInstances: 10, maxInstances: 10 })).toEqual(invalid)
    expect(firstProblem({ ...python, minInstances: 0, maxInstances: 0 })).toEqual(invalid)
    expect(firstProblem({ ...python, minInstances: 0, maxInstances: 11 })).toEqual(invalid)
    expect(firstProblem({ ...python, minInstances: 1.5, maxInstances: 10 })).toEqual(invalid)
    expect(firstProblem({ ...python, minInstances: 0, maxInstances: 2.5 })).toEqual(invalid)
    expect(firstProblem({ ...python, minInstances: Number.NaN, maxInstances: 10 })).toEqual(invalid)
  })

  it('refuses a minimum that is not below the maximum, even when each is in its range', () => {
    expect(firstProblem({ ...python, minInstances: 5, maxInstances: 5 })).toEqual({ kind: 'instancesInvalid' })
    expect(firstProblem({ ...python, minInstances: 6, maxInstances: 5 })).toEqual({ kind: 'instancesInvalid' })
    expect(firstProblem({ ...python, minInstances: 4, maxInstances: 5 })).toBeNull()
  })

  it.each([
    ['1ABC', 'envNameInvalid'],
    ['MY-VAR', 'envNameInvalid'],
    ['', 'envNameInvalid'],
    ['TITAN_X', 'envNameReserved'],
    ['PORT', 'envNameReserved'],
    ['K_SERVICE', 'envNameReserved'],
    ['K_REVISION', 'envNameReserved'],
    ['K_CONFIGURATION', 'envNameReserved'],
  ])('refuses the variable name %j', (name, kind) => {
    expect(firstProblem({ ...python, env: [{ name, value: 'x' }] })).toMatchObject({ kind })
  })

  it('refuses a name used twice, across variables and secrets', () => {
    expect(firstProblem({ ...python, env: [{ name: 'A', value: '1' }, { name: 'A', value: '2' }] })).toEqual({ kind: 'envNameDuplicate', name: 'A' })
    expect(firstProblem({
      ...python,
      env: [{ name: 'DB', value: '1' }],
      secrets: [{ envName: 'DB', secret: 'db-password', version: 'latest' }],
    })).toEqual({ kind: 'envNameDuplicate', name: 'DB' })
  })

  it('wants a secret picked for every secret variable', () => {
    expect(firstProblem({ ...python, secrets: [{ envName: 'DB', secret: '', version: 'latest' }] })).toEqual({ kind: 'secretIncomplete' })
  })

  it('takes a schedule of five numeric cron fields and nothing else', () => {
    expect(firstProblem({ ...python, schedule: '*/5 * * * *' })).toBeNull()
    expect(firstProblem({ ...python, schedule: '0 9 * * 1-5' })).toBeNull()
    expect(firstProblem({ ...python, schedule: '* * * *' })).toEqual({ kind: 'scheduleInvalid' })
    expect(firstProblem({ ...python, schedule: '0 9 * * MON' })).toEqual({ kind: 'scheduleInvalid' })
    expect(firstProblem({ ...python, schedule: '@daily' })).toEqual({ kind: 'scheduleInvalid' })
  })
})

describe('toUploadConfig', () => {
  it('sends the defaults of a plain function and leaves out what is empty', () => {
    expect(toUploadConfig(python)).toEqual({
      runtime: 'python3.15', handler: 'main.handler', memoryMiB: DEFAULT_MEMORY_MIB, timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
      minInstances: 0, maxInstances: 10,
    })
  })

  it('always sends both instance numbers, as the draft holds them', () => {
    expect(toUploadConfig({ ...python, minInstances: 2, maxInstances: 5 })).toMatchObject({ minInstances: 2, maxInstances: 5 })
    expect(toUploadConfig({ ...python, minInstances: 0, maxInstances: 1 })).toMatchObject({ minInstances: 0, maxInstances: 1 })
  })

  it('sends variables by name, secrets as latest or a number, and the schedule on one line', () => {
    expect(toUploadConfig({
      ...python,
      memoryMiB: 512,
      env: [{ name: ' LOG_LEVEL ', value: 'info' }],
      secrets: [
        { envName: 'DB_PASSWORD', secret: 'db-password', version: 'latest' },
        { envName: 'API_KEY', secret: 'api-key', version: '2' },
      ],
      schedule: '  */5   * * * * ',
    })).toEqual({
      runtime: 'python3.15',
      handler: 'main.handler',
      memoryMiB: 512,
      timeoutSeconds: 30,
      minInstances: 0,
      maxInstances: 10,
      env: { LOG_LEVEL: 'info' },
      secrets: {
        DB_PASSWORD: { secret: 'db-password', version: 'latest' },
        API_KEY: { secret: 'api-key', version: 2 },
      },
      schedule: '*/5 * * * *',
    })
  })

  it('sends the run timeout only with a schedule, and none when it is left out', () => {
    expect(toUploadConfig({ ...python, schedule: '0 * * * *', cronTimeoutSeconds: 120 })).toMatchObject({ timeoutSeconds: 30, cronTimeoutSeconds: 120 })
    expect(toUploadConfig({ ...python, schedule: '0 * * * *', cronTimeoutSeconds: null })).not.toHaveProperty('cronTimeoutSeconds')
    expect(toUploadConfig({ ...python, schedule: '', cronTimeoutSeconds: 120 })).not.toHaveProperty('cronTimeoutSeconds')
  })

  it('sends no handler for Go', () => {
    expect(toUploadConfig({ ...EMPTY_DRAFT, runtime: 'go', handler: 'ignored.handler' })).not.toHaveProperty('handler')
  })
})

describe('draftFromVersion', () => {
  it('starts a new version from the one before it, each secret at latest so a new value reaches the function', () => {
    expect(draftFromVersion({
      runtime: 'nodejs26', handler: 'index.handler', memoryMiB: 256, timeoutSeconds: 60, cronTimeoutSeconds: 120, minInstances: 2, maxInstances: 5,
      env: { A: '1' }, secrets: { DB: { secret: 'db-password', version: 3 } }, schedule: '0 * * * *',
    })).toEqual({
      runtime: 'nodejs26', handler: 'index.handler', memoryMiB: 256, timeoutSeconds: 60, cronTimeoutSeconds: 120, minInstances: 2, maxInstances: 5,
      env: [{ name: 'A', value: '1' }],
      secrets: [{ envName: 'DB', secret: 'db-password', version: 'latest' }],
      schedule: '0 * * * *',
    })
  })

  it('reads a Go version with no handler and no schedule as empty fields', () => {
    expect(draftFromVersion({ runtime: 'go', handler: null, memoryMiB: 128, timeoutSeconds: 30, cronTimeoutSeconds: 30, minInstances: 0, maxInstances: 10, env: {}, secrets: {}, schedule: null }))
      .toMatchObject({ handler: '', schedule: '', env: [], secrets: [], memoryMiB: 256 })   // a version of the dropped 128 MiB is offered as 256
  })

  const stored = { runtime: 'python3.15', handler: 'main.handler', memoryMiB: 256, minInstances: 0, maxInstances: 10, env: {}, secrets: {} }

  it('leaves the run timeout unset when it is the timeout, and when the version has no schedule', () => {
    expect(draftFromVersion({ ...stored, timeoutSeconds: 30, cronTimeoutSeconds: 30, schedule: '0 * * * *' }).cronTimeoutSeconds).toBeNull()
    expect(draftFromVersion({ ...stored, timeoutSeconds: 30, cronTimeoutSeconds: 120, schedule: null }).cronTimeoutSeconds).toBeNull()
  })

  it('reads a version from a control plane that sends no instance numbers as the defaults', () => {
    const bare: Partial<Parameters<typeof draftFromVersion>[0]> = { ...stored, timeoutSeconds: 30, cronTimeoutSeconds: 30, schedule: '0 * * * *' }
    delete bare.minInstances
    delete bare.maxInstances
    const draft = draftFromVersion(bare as Parameters<typeof draftFromVersion>[0])
    expect(draft).toMatchObject({ minInstances: DEFAULT_MIN_INSTANCES, maxInstances: DEFAULT_MAX_INSTANCES })
    expect(firstProblem(draft)).toBeNull()
  })

  it('offers a version made before the URL stopped at 60 seconds as the most it takes, keeping a run timeout that was the longer one', () => {
    expect(draftFromVersion({ ...stored, timeoutSeconds: 200, cronTimeoutSeconds: 200, schedule: null })).toMatchObject({ timeoutSeconds: 60, cronTimeoutSeconds: null })
    expect(draftFromVersion({ ...stored, timeoutSeconds: 200, cronTimeoutSeconds: 200, schedule: '0 * * * *' })).toMatchObject({ timeoutSeconds: 60, cronTimeoutSeconds: 200 })
    expect(draftFromVersion({ ...stored, timeoutSeconds: 60, cronTimeoutSeconds: 60, schedule: '0 * * * *' })).toMatchObject({ timeoutSeconds: 60, cronTimeoutSeconds: null })
  })
})

describe('MEMORY_SIZES_MIB', () => {
  it('is the four sizes a function takes, 256 to 2048 MiB, and the default is the smallest', () => {
    expect(MEMORY_SIZES_MIB).toEqual([256, 512, 1024, 2048])
    expect(DEFAULT_MEMORY_MIB).toBe(256)
    expect(MEMORY_SIZES_MIB).toContain(DEFAULT_MEMORY_MIB)
  })
})

describe('sizeFor', () => {
  it('keeps a size and lifts any other memory to the smallest size that holds it', () => {
    expect([256, 512, 1024, 2048].map(sizeFor)).toEqual([256, 512, 1024, 2048])
    expect([384, 640, 768, 1536, 100, 128, 129].map(sizeFor)).toEqual([512, 1024, 1024, 2048, 256, 256, 256])
    expect([0, -5].map(sizeFor)).toEqual([256, 256])
    expect(sizeFor(4096)).toBe(2048)
    expect(sizeFor(Number.NaN)).toBe(DEFAULT_MEMORY_MIB)
  })

  it('draftFromVersion offers a version made before the sizes as a size, not as its old memory', () => {
    const draft = draftFromVersion({
      runtime: 'python3.15', handler: 'main.handler', memoryMiB: 384, timeoutSeconds: 30, cronTimeoutSeconds: 30, minInstances: 0, maxInstances: 10, env: {}, secrets: {}, schedule: null,
    })
    expect(draft.memoryMiB).toBe(512)
  })
})

describe('instance limits', () => {
  it('are a minimum of 0 to 9 and a maximum of 1 to 10, defaulting to none kept and ten at most', () => {
    expect([MIN_INSTANCES, MAX_MIN_INSTANCES, MIN_MAX_INSTANCES, MAX_INSTANCES]).toEqual([0, 9, 1, 10])
    expect([DEFAULT_MIN_INSTANCES, DEFAULT_MAX_INSTANCES]).toEqual([0, 10])
    expect(EMPTY_DRAFT).toMatchObject({ minInstances: 0, maxInstances: 10 })
  })
})
