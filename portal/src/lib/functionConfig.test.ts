import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MEMORY_MIB, DEFAULT_TIMEOUT_SECONDS, EMPTY_DRAFT, MEMORY_SIZES_MIB, draftFromVersion, sizeFor, firstProblem, takesHandler, toUploadConfig,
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

  it('keeps the timeout between 15 and 300 whole seconds', () => {
    expect(firstProblem({ ...python, timeoutSeconds: 0 })).toEqual({ kind: 'timeoutInvalid' })
    expect(firstProblem({ ...python, timeoutSeconds: 14 })).toEqual({ kind: 'timeoutInvalid' })
    expect(firstProblem({ ...python, timeoutSeconds: 15 })).toBeNull()
    expect(firstProblem({ ...python, timeoutSeconds: 301 })).toEqual({ kind: 'timeoutInvalid' })
    expect(firstProblem({ ...python, timeoutSeconds: 1.5 })).toEqual({ kind: 'timeoutInvalid' })
    expect(firstProblem({ ...python, timeoutSeconds: 300 })).toBeNull()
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
    })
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
      env: { LOG_LEVEL: 'info' },
      secrets: {
        DB_PASSWORD: { secret: 'db-password', version: 'latest' },
        API_KEY: { secret: 'api-key', version: 2 },
      },
      schedule: '*/5 * * * *',
    })
  })

  it('sends no handler for Go', () => {
    expect(toUploadConfig({ ...EMPTY_DRAFT, runtime: 'go', handler: 'ignored.handler' })).not.toHaveProperty('handler')
  })
})

describe('draftFromVersion', () => {
  it('starts a new version from the one before it, each secret at latest so a new value reaches the function', () => {
    expect(draftFromVersion({
      runtime: 'nodejs26', handler: 'index.handler', memoryMiB: 256, timeoutSeconds: 60,
      env: { A: '1' }, secrets: { DB: { secret: 'db-password', version: 3 } }, schedule: '0 * * * *',
    })).toEqual({
      runtime: 'nodejs26', handler: 'index.handler', memoryMiB: 256, timeoutSeconds: 60,
      env: [{ name: 'A', value: '1' }],
      secrets: [{ envName: 'DB', secret: 'db-password', version: 'latest' }],
      schedule: '0 * * * *',
    })
  })

  it('reads a Go version with no handler and no schedule as empty fields', () => {
    expect(draftFromVersion({ runtime: 'go', handler: null, memoryMiB: 128, timeoutSeconds: 30, env: {}, secrets: {}, schedule: null }))
      .toMatchObject({ handler: '', schedule: '', env: [], secrets: [], memoryMiB: 256 })   // a version of the dropped 128 MiB is offered as 256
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
      runtime: 'python3.15', handler: 'main.handler', memoryMiB: 384, timeoutSeconds: 30, env: {}, secrets: {}, schedule: null,
    })
    expect(draft.memoryMiB).toBe(512)
  })
})
