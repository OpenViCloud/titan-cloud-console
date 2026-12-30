import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  useCreateFunction, useDeployFunction, useFunctionClusters, useFunctionRuntimes, useFunctionSizes, useUploadFunctionVersion, type FunctionSize,
} from '@/hooks/useFunctions'
import { useFunctionSecrets } from '@/hooks/useFunctionSecrets'
import {
  EMPTY_DRAFT, MAX_INSTANCES, MAX_MIN_INSTANCES, MAX_CRON_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS, MAX_ZIP_BYTES, MEMORY_SIZES_MIB, MIN_INSTANCES, MIN_MAX_INSTANCES, MIN_TIMEOUT_SECONDS,
  firstProblem, takesHandler, toUploadConfig, type ConfigDraft, type ConfigProblem,
} from '@/lib/functionConfig'
import { functionErrorText } from '@/lib/functionErrors'
import { useFormat, useT } from '@/i18n/LanguageContext'
import type { Messages } from '@/i18n/en'

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/
const NAME_MAX = 100

const fieldClass = 'text-[13px] font-medium text-soft-foreground'
const selectClass =
  'h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-40'

/**
 * The sizes the form lists: what the server sends, smallest first. While it has not answered (or a host answers nothing)
 * the four sizes show with no price, so the form never offers a memory the server refuses.
 */
function sizeOptions(sizes: FunctionSize[] | undefined): { memoryMiB: number; cpuMillicores: number; pricePerHour: number | null }[] {
  if (sizes && sizes.length > 0) {
    return [...sizes].sort((a, b) => a.memoryMiB - b.memoryMiB)
  }
  return MEMORY_SIZES_MIB.map(memoryMiB => ({ memoryMiB, cpuMillicores: 0, pricePerHour: null }))
}

function problemText(problem: ConfigProblem, t: Messages): string {
  switch (problem.kind) {
    case 'runtimeRequired': return t.functionForm.runtimeRequired
    case 'handlerRequired': return t.functionForm.handlerRequired
    case 'handlerInvalid': return t.functionForm.handlerInvalid
    case 'timeoutInvalid': return t.functionForm.timeoutInvalid
    case 'cronTimeoutInvalid': return t.functionForm.cronTimeoutInvalid
    case 'instancesInvalid': return t.functionForm.instancesInvalid
    case 'envNameInvalid': return t.functionForm.envNameInvalid(problem.name)
    case 'envNameReserved': return t.functionForm.envNameReserved(problem.name)
    case 'envNameDuplicate': return t.functionForm.envNameDuplicate(problem.name)
    case 'secretIncomplete': return t.functionForm.secretIncomplete
    case 'scheduleInvalid': return t.functionForm.scheduleInvalid
  }
}

type Step = 'idle' | 'create' | 'upload' | 'deploy'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Absent: create a function, then upload and deploy its first version. Present: a new version of that function.
  target?: { functionId: string }
  // The draft the form starts from (a new version starts from the latest one).
  initial?: ConfigDraft
  // The version whose code the new version may keep instead of a zip: the one the draft starts from.
  keepable?: { versionId: string; number: number }
  onDone?: (functionId: string) => void
}

/**
 * One submission is up to three requests: create (new function only), upload, deploy. What a failed submission already
 * made is kept: the next one goes on from the function it created and deploys the version it uploaded, instead of
 * creating or uploading a second one.
 */
export function FunctionUploadModal({ open, onOpenChange, target, initial, keepable, onDone }: Props) {
  const t = useT()
  const f = useFormat()
  const { data: clusters = [] } = useFunctionClusters()
  const { data: runtimes = [] } = useFunctionRuntimes()
  const { data: sizes } = useFunctionSizes()
  const { data: secrets = [] } = useFunctionSecrets()
  const createFunction = useCreateFunction()
  const upload = useUploadFunctionVersion()
  const deploy = useDeployFunction()

  const [name, setName] = useState('')
  const [draft, setDraft] = useState<ConfigDraft>(initial ?? EMPTY_DRAFT)
  const [code, setCode] = useState<File | null>(null)
  // Keeping the code of an earlier version is the way of a version whose config changes; a zip is the way of new code.
  const [keepCode, setKeepCode] = useState(keepable !== undefined)
  const [error, setError] = useState('')
  // What the last submit refused before sending anything. It shows only while the form still has that problem.
  const [refused, setRefused] = useState('')
  const [step, setStep] = useState<Step>('idle')
  // The function and the version this submission made, kept when a later step failed.
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [uploadedId, setUploadedId] = useState<string | null>(null)

  const working = step !== 'idle'
  // Once a version is uploaded, its config and zip are what the next submit deploys: the form locks so no edit is
  // silently dropped.
  const locked = working || uploadedId !== null
  const creating = target === undefined
  // MVP: one function cluster (titan-ops features/ovc-function/design.md#function-cluster-ops), so it is not a choice.
  const clusterId = clusters.length > 0 ? clusters[0].id : ''

  function set<K extends keyof ConfigDraft>(key: K, value: ConfigDraft[K]) {
    setDraft(d => ({ ...d, [key]: value }))
  }

  function close() {
    setName('')
    setDraft(initial ?? EMPTY_DRAFT)
    setCode(null)
    setKeepCode(keepable !== undefined)
    setError('')
    setRefused('')
    setStep('idle')
    setCreatedId(null)
    setUploadedId(null)
    onOpenChange(false)
  }

  function localProblem(): string | null {
    if (creating && createdId === null) {
      const trimmed = name.trim()
      if (trimmed === '') return t.functionForm.nameRequired
      if (trimmed.length > NAME_MAX || !NAME.test(trimmed)) return t.functionForm.nameInvalid
    }
    if (uploadedId !== null) return null
    const problem = firstProblem(draft)
    if (problem !== null) return problemText(problem, t)
    if (keepCode) return null
    if (code === null) return t.functionForm.codeRequired
    if (code.size > MAX_ZIP_BYTES) return t.functionForm.codeTooLarge
    return null
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const problem = localProblem()
    setError('')
    setRefused(problem ?? '')
    if (problem !== null) {
      return
    }
    let functionId = target?.functionId ?? createdId
    let versionId = uploadedId
    try {
      if (functionId === null) {
        setStep('create')
        functionId = (await createFunction.mutateAsync({ name: name.trim(), clusterId })).functionId
        setCreatedId(functionId)
      }
      if (versionId === null) {
        setStep('upload')
        versionId = (await upload.mutateAsync(
          keepCode && keepable !== undefined
            ? { functionId, config: { ...toUploadConfig(draft), fromVersionId: keepable.versionId } }
            : { functionId, config: toUploadConfig(draft), code: code! },
        )).versionId
        setUploadedId(versionId)
      }
      setStep('deploy')
      await deploy.mutateAsync({ functionId, versionId })
      toast.success(t.functionForm.deployStarted)
      const done = functionId
      close()
      onDone?.(done)
    } catch (err) {
      setStep('idle')
      const text = functionErrorText(err, t, versionId !== null ? 'deploy' : keepCode ? 'keep' : 'upload')
      // A version discarded meanwhile cannot be deployed: the next submit uploads anew.
      const errCode = (err as { response?: { data?: { code?: string } } }).response?.data?.code
      if (errCode === 'FUNCTION_VERSION_NOT_FOUND' && versionId === null && keepCode) {
        // The version whose code was to be kept is gone: nothing was made, and the form stays as it is, on the zip.
        setKeepCode(false)
        setError(t.functionForm.sourceGoneRetry)
      } else if (errCode === 'FUNCTION_VERSION_NOT_FOUND') {
        setUploadedId(null)
        setError(keepCode ? t.functionForm.madeGoneRetry : t.functionForm.versionGoneRetry)
      } else if (versionId !== null) {
        setError(`${keepCode ? t.functionForm.madeNotDeployed : t.functionForm.uploadedNotDeployed} ${text}`)
      } else if (functionId !== null && creating) {
        setError(`${t.functionForm.createdNotDeployed(name.trim())} ${text}`)
      } else {
        setError(text)
      }
    }
  }

  const supportEndsOn = runtimes.find(r => r.name === draft.runtime)?.supportEndsOn ?? null
  const shownError = error !== '' ? error : refused !== '' && localProblem() === refused ? refused : ''

  const stepText = step === 'create' ? t.functionForm.stepCreate
    : step === 'upload' ? (keepCode ? t.functionForm.stepMakeVersion : t.functionForm.stepUpload)
    : t.functionForm.stepDeploy

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !working) { close() } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{creating ? t.functionForm.createTitle : t.functionForm.uploadTitle}</DialogTitle>
          <DialogDescription>{creating ? t.functionForm.createDescription : t.functionForm.uploadDescription}</DialogDescription>
        </DialogHeader>
        {/* noValidate: the browser would refuse a number out of range in its own language, before localProblem names it. */}
        <form noValidate onSubmit={handleSubmit} className="space-y-4" aria-busy={working}>
          {creating && (
            <div className="space-y-1.5">
              <label htmlFor="function-name" className={fieldClass}>{t.functionForm.name}</label>
              <Input
                id="function-name"
                placeholder={t.functionForm.namePlaceholder}
                value={name}
                onChange={e => setName(e.target.value)}
                disabled={working || createdId !== null}
                autoFocus
              />
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="function-runtime" className={fieldClass}>{t.functionForm.runtime}</label>
              <select
                id="function-runtime"
                className={selectClass}
                value={draft.runtime}
                onChange={e => set('runtime', e.target.value)}
                disabled={locked}
                aria-describedby={supportEndsOn === null ? undefined : 'function-runtime-hint'}
              >
                <option value="">{t.functionForm.selectRuntime}</option>
                {runtimes.map(r => (
                  <option key={r.name} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
              {supportEndsOn !== null && <p id="function-runtime-hint" className="text-xs text-faint">{t.functionForm.supportedUntil(f.date(supportEndsOn))}</p>}
            </div>
            {takesHandler(draft.runtime) && (
              <div className="space-y-1.5">
                <label htmlFor="function-handler" className={fieldClass}>{t.functionForm.handler}</label>
                <Input
                  id="function-handler"
                  placeholder={t.functionForm.handlerPlaceholder}
                  value={draft.handler}
                  onChange={e => set('handler', e.target.value)}
                  disabled={locked}
                  aria-describedby="function-handler-hint"
                />
                <p id="function-handler-hint" className="text-xs text-faint">{t.functionForm.handlerHint}</p>
              </div>
            )}
            <div className="space-y-1.5">
              <label htmlFor="function-memory" className={fieldClass}>{t.functionForm.memory}</label>
              <select
                id="function-memory"
                className={selectClass}
                value={draft.memoryMiB}
                onChange={e => set('memoryMiB', Number(e.target.value))}
                disabled={locked}
                aria-describedby="function-memory-hint"
              >
                {sizeOptions(sizes).map(size => (
                  <option key={size.memoryMiB} value={size.memoryMiB}>
                    {size.pricePerHour === null
                      ? t.functionForm.memoryOption(size.memoryMiB)
                      : t.functionForm.sizeOption(size.memoryMiB, f.vcpu(size.cpuMillicores), f.rate(size.pricePerHour))}
                  </option>
                ))}
              </select>
              <p id="function-memory-hint" className="text-xs text-faint">{t.functionForm.sizeHint}</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="function-timeout" className={fieldClass}>{t.functionForm.timeout}</label>
              <Input
                id="function-timeout"
                type="number"
                min={MIN_TIMEOUT_SECONDS}
                max={MAX_TIMEOUT_SECONDS}
                value={draft.timeoutSeconds}
                onChange={e => set('timeoutSeconds', Number(e.target.value))}
                disabled={locked}
                aria-describedby="function-timeout-hint"
              />
              <p id="function-timeout-hint" className="text-xs text-faint">{t.functionForm.timeoutHint}</p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="function-min-instances" className={fieldClass}>{t.functionForm.minInstances}</label>
              <Input
                id="function-min-instances"
                type="number"
                min={MIN_INSTANCES}
                max={MAX_MIN_INSTANCES}
                value={draft.minInstances}
                onChange={e => set('minInstances', Number(e.target.value))}
                disabled={locked}
                aria-describedby="function-instances-hint"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="function-max-instances" className={fieldClass}>{t.functionForm.maxInstances}</label>
              <Input
                id="function-max-instances"
                type="number"
                min={MIN_MAX_INSTANCES}
                max={MAX_INSTANCES}
                value={draft.maxInstances}
                onChange={e => set('maxInstances', Number(e.target.value))}
                disabled={locked}
                aria-describedby="function-instances-hint"
              />
            </div>
            <p id="function-instances-hint" className="text-xs text-faint sm:col-span-2">{t.functionForm.instancesHint}</p>
          </div>

          <fieldset className="space-y-2">
            <legend className={fieldClass}>{t.functionForm.env}</legend>
            {draft.env.map((row, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                <Input
                  aria-label={t.functionForm.envNameAt(i + 1)}
                  placeholder={t.functionForm.envName}
                  value={row.name}
                  onChange={e => set('env', draft.env.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))}
                  disabled={locked}
                  className="font-mono text-xs"
                />
                <Input
                  aria-label={t.functionForm.envValueAt(i + 1)}
                  placeholder={t.functionForm.envValue}
                  value={row.value}
                  onChange={e => set('env', draft.env.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))}
                  disabled={locked}
                  className="font-mono text-xs"
                />
                <Button type="button" variant="ghost" size="icon" aria-label={t.functionForm.removeRowAt(i + 1)}
                  onClick={() => set('env', draft.env.filter((_, j) => j !== i))} disabled={locked}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="ghost" onClick={() => set('env', [...draft.env, { name: '', value: '' }])} disabled={locked}>
              <Plus className="h-4 w-4" />
              {t.functionForm.addEnv}
            </Button>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className={fieldClass}>{t.functionForm.secrets}</legend>
            {secrets.length === 0 && <p className="text-xs text-faint">{t.functionForm.noSecrets}</p>}
            {draft.secrets.map((row, i) => {
              const picked = secrets.find(s => s.name === row.secret)
              return (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(8.5rem,1fr)_auto]">
                  <div className="col-span-3 sm:col-span-1">
                    <Input
                      aria-label={t.functionForm.secretVariableAt(i + 1)}
                      placeholder={t.functionForm.secretVariable}
                      value={row.envName}
                      onChange={e => set('secrets', draft.secrets.map((r, j) => (j === i ? { ...r, envName: e.target.value } : r)))}
                      disabled={locked}
                      className="font-mono text-xs"
                    />
                  </div>
                  <select
                    aria-label={t.functionForm.secretAt(i + 1)}
                    className={selectClass}
                    value={row.secret}
                    onChange={e => set('secrets', draft.secrets.map((r, j) => (j === i ? { ...r, secret: e.target.value, version: 'latest' } : r)))}
                    disabled={locked}
                  >
                    <option value="">{t.functionForm.selectSecret}</option>
                    {secrets.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
                  </select>
                  <select
                    aria-label={t.functionForm.secretVersionAt(i + 1)}
                    className={selectClass}
                    value={row.version}
                    onChange={e => set('secrets', draft.secrets.map((r, j) => (j === i ? { ...r, version: e.target.value } : r)))}
                    disabled={locked}
                  >
                    <option value="latest">{t.functionForm.latest}</option>
                    {(picked?.versions ?? []).map(v => (
                      <option key={v.version} value={String(v.version)}>{t.functionForm.versionOption(v.version)}</option>
                    ))}
                  </select>
                  <Button type="button" variant="ghost" size="icon" aria-label={t.functionForm.removeRowAt(i + 1)}
                    onClick={() => set('secrets', draft.secrets.filter((_, j) => j !== i))} disabled={locked}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )
            })}
            {secrets.length > 0 && (
              <Button type="button" variant="ghost" disabled={locked}
                onClick={() => set('secrets', [...draft.secrets, { envName: '', secret: '', version: 'latest' }])}>
                <Plus className="h-4 w-4" />
                {t.functionForm.addSecret}
              </Button>
            )}
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor="function-schedule" className={fieldClass}>{t.functionForm.schedule}</label>
            <Input
              id="function-schedule"
              placeholder={t.functionForm.schedulePlaceholder}
              value={draft.schedule}
              onChange={e => set('schedule', e.target.value)}
              disabled={locked}
              className="font-mono text-xs"
              aria-describedby="function-schedule-hint"
            />
            <p id="function-schedule-hint" className="text-xs text-faint">{t.functionForm.scheduleHint}</p>
          </div>

          {draft.schedule.trim() !== '' && (
            <div className="space-y-1.5">
              <label htmlFor="function-cron-timeout" className={fieldClass}>{t.functionForm.cronTimeout}</label>
              <Input
                id="function-cron-timeout"
                type="number"
                min={MIN_TIMEOUT_SECONDS}
                max={MAX_CRON_TIMEOUT_SECONDS}
                value={draft.cronTimeoutSeconds ?? ''}
                // onInput: a lone "-" leaves the value empty, and React fires no onChange for a value that did not change.
                onInput={e => set('cronTimeoutSeconds', e.currentTarget.value === '' && !e.currentTarget.validity.badInput ? null : Number(e.currentTarget.value))}
                disabled={locked}
                aria-describedby="function-cron-timeout-hint"
              />
              <p id="function-cron-timeout-hint" className="text-xs text-faint">{t.functionForm.cronTimeoutHint}</p>
            </div>
          )}

          {keepable !== undefined && (
            <fieldset className="space-y-2">
              <legend className={fieldClass}>{t.functionForm.codeSource}</legend>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="radio" name="function-code-source" checked={keepCode} onChange={() => { setKeepCode(true); setError(''); setRefused('') }} disabled={locked} />
                {t.functionForm.keepCode(keepable.number)}
              </label>
              <p className="pl-6 text-xs text-faint">{t.functionForm.keepCodeHint}</p>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="radio" name="function-code-source" checked={!keepCode} onChange={() => { setKeepCode(false); setError(''); setRefused('') }} disabled={locked} />
                {t.functionForm.uploadNewCode}
              </label>
            </fieldset>
          )}

          {!keepCode && (
            <div className="space-y-1.5">
              <label htmlFor="function-code" className={fieldClass}>{t.functionForm.code}</label>
              {/* The browser words its own file button in its own language, so the input lies transparent over ours: a
                  click, the keyboard and a dropped file still reach it. */}
              <div className="relative flex items-center gap-3">
                <input
                  id="function-code"
                  type="file"
                  accept=".zip,application/zip"
                  onChange={e => setCode(e.target.files?.[0] ?? null)}
                  disabled={locked}
                  title={code?.name ?? t.functionForm.noFileChosen}
                  aria-describedby="function-code-file function-code-hint"
                  className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
                />
                <span aria-hidden="true" className="shrink-0 rounded-md border border-border bg-card px-3 py-1.5 text-sm text-foreground peer-hover:bg-muted peer-focus-visible:ring-1 peer-focus-visible:ring-ring peer-disabled:opacity-40">
                  {t.functionForm.chooseFile}
                </span>
                <span id="function-code-file" className="min-w-0 truncate text-sm text-soft-foreground">{code?.name ?? t.functionForm.noFileChosen}</span>
              </div>
              <p id="function-code-hint" className="text-xs text-faint">{t.functionForm.codeHint}</p>
            </div>
          )}

          {working && <p role="status" className="text-xs text-soft-foreground">{stepText}</p>}
          {shownError !== '' && (
            <p role="alert" className="rounded-md border border-bad-border bg-bad-soft px-3 py-2 text-xs text-bad">{shownError}</p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={working} onClick={close}>{t.common.cancel}</Button>
            </DialogClose>
            <Button type="submit" disabled={working || (creating && clusterId === '')}>
              {working ? t.functionForm.working : creating ? t.functionForm.createSubmit : keepCode ? t.functionForm.keepSubmit : t.functionForm.uploadSubmit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
