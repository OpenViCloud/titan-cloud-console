import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { RefreshCw, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { AxiosError } from 'axios'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { FunctionUploadModal } from '@/components/function/FunctionUploadModal'
import { FunctionDomainsPanel } from '@/components/function/FunctionDomainsPanel'
import {
  LOG_WINDOWS_MINUTES, useDeleteFunction, useDeployFunction, useFunctionClusters, useFunctionLogs, useFunctionVersions, useFunctions,
  type CloudFunction, type FunctionVersion, type LogWindowMinutes,
} from '@/hooks/useFunctions'
import { canDeleteFunction, canDeployVersion, functionFailureNote, functionStateVariant } from '@/lib/functionState'
import { draftFromVersion } from '@/lib/functionConfig'
import { functionErrorText } from '@/lib/functionErrors'
import { cn } from '@/lib/utils'
import { useFormat, useT } from '@/i18n/LanguageContext'
import type { Messages } from '@/i18n/en'

type Tab = 'overview' | 'versions' | 'logs' | 'domains'

function tabs(t: Messages): { id: Tab; label: string }[] {
  return [
    { id: 'overview', label: t.functionDetail.tabOverview },
    { id: 'versions', label: t.functionDetail.tabVersions },
    { id: 'logs', label: t.functionDetail.tabLogs },
    { id: 'domains', label: t.functionDetail.tabDomains },
  ]
}

function Fact({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0 border-t border-border px-5 py-4">
      <dt className="text-[12px] text-faint">{label}</dt>
      <dd className={cn('mt-0.5 break-words font-medium', mono === true && 'font-mono text-[13px]')}>{children}</dd>
    </div>
  )
}

function versionLabel(versions: FunctionVersion[], id: string | null, t: Messages): string {
  if (id === null) {
    return t.functionDetail.none
  }
  const version = versions.find(v => v.id === id)
  return version === undefined ? id : t.functionDetail.versionNumber(version.number)
}

function VersionsPanel({ fn, versions, isLoading, isError }: {
  fn: CloudFunction
  versions: FunctionVersion[]
  isLoading: boolean
  isError: boolean
}) {
  const t = useT()
  const f = useFormat()
  const deploy = useDeployFunction()

  async function deployVersion(version: FunctionVersion) {
    try {
      await deploy.mutateAsync({ functionId: fn.id, versionId: version.id })
      toast.success(t.functionForm.deployStarted)
    } catch (err) {
      toast.error(functionErrorText(err, t, 'deploy'))
    }
  }

  if (isError) {
    return <p className="px-5 py-4 text-sm text-bad">{t.functionVersions.loadFailed}</p>
  }
  if (isLoading) {
    return <div className="m-5 h-16 animate-pulse rounded bg-muted" />
  }
  if (versions.length === 0) {
    return (
      <div className="px-5 py-12 text-center">
        <p className="text-[13px] font-medium text-faint">{t.functionVersions.empty}</p>
        <p className="text-xs text-faint">{t.functionVersions.emptyHint}</p>
      </div>
    )
  }
  return (
    <ul className="divide-y divide-border">
      {versions.map(version => {
        const running = fn.runningVersionId === version.id
        const deploying = fn.deployingVersionId === version.id
        const env = Object.entries(version.env)
        const secrets = Object.entries(version.secrets)
        return (
          <li key={version.id} className="px-5 py-4" data-testid={`version-${version.number}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{t.functionDetail.versionNumber(version.number)}</span>
                {running && <Badge variant="success">{t.functionVersions.running}</Badge>}
                {deploying && <Badge variant="warning">{t.functionVersions.deploying}</Badge>}
                <span className="text-[13px] text-muted-foreground">
                  {version.runtime}{version.handler === null ? '' : ` · ${version.handler}`} · {t.functionVersions.memory(version.memoryMiB)} · {t.functionVersions.timeout(version.timeoutSeconds)} · {version.schedule !== null && `${t.functionVersions.cronTimeout(version.cronTimeoutSeconds)} · `}{t.functionVersions.instances(version.minInstances, version.maxInstances)}
                </span>
              </div>
              {canDeployVersion(fn, version.id) && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={t.functionVersions.deployVersion(version.number)}
                  disabled={deploy.isPending}
                  onClick={() => deployVersion(version)}
                >
                  {t.functionVersions.deploy}
                </Button>
              )}
            </div>
            <dl className="mt-2 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-[auto_1fr]">
              <dt className="text-faint">{t.functionVersions.schedule}</dt>
              <dd className="font-mono text-xs">{version.schedule ?? t.functionVersions.noSchedule}</dd>
              {env.length > 0 && (
                <>
                  <dt className="text-faint">{t.functionVersions.env}</dt>
                  <dd className="space-y-0.5 font-mono text-xs">
                    {env.map(([name, value]) => <div key={name} className="break-all">{name}={value}</div>)}
                  </dd>
                </>
              )}
              {secrets.length > 0 && (
                <>
                  <dt className="text-faint">{t.functionVersions.secrets}</dt>
                  <dd className="space-y-0.5 font-mono text-xs">
                    {secrets.map(([name, ref]) => <div key={name}>{name} ← {t.functionVersions.secretRef(ref.secret, ref.version)}</div>)}
                  </dd>
                </>
              )}
            </dl>
            <p className="mt-1 text-xs text-faint">{t.functionVersions.uploaded(f.dateTime(version.createdAt))}</p>
          </li>
        )
      })}
    </ul>
  )
}

function windowLabel(minutes: LogWindowMinutes, t: Messages): string {
  switch (minutes) {
    case 15: return t.functionLogs.last15m
    case 60: return t.functionLogs.last1h
    case 24 * 60: return t.functionLogs.last24h
    default: return t.functionLogs.last7d
  }
}

function LogsPanel({ fn, versions }: { fn: CloudFunction; versions: FunctionVersion[] }) {
  const t = useT()
  const f = useFormat()
  const [windowMinutes, setWindowMinutes] = useState<LogWindowMinutes>(60)
  const { data: lines = [], isLoading, isError, error, refetch, isFetching } = useFunctionLogs(fn.id, windowMinutes)
  const unavailable = (error as AxiosError<{ code?: string }> | null)?.response?.data?.code === 'FUNCTION_LOGS_UNAVAILABLE'

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
        <label className="flex items-center gap-2 text-[13px] text-soft-foreground">
          {t.functionLogs.range}
          <select
            className="h-8 rounded-md border border-border bg-card px-2 text-sm"
            value={windowMinutes}
            onChange={e => setWindowMinutes(Number(e.target.value) as LogWindowMinutes)}
          >
            {LOG_WINDOWS_MINUTES.map(m => <option key={m} value={m}>{windowLabel(m, t)}</option>)}
          </select>
        </label>
        <Button size="sm" variant="ghost" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} />
          {t.functionLogs.refresh}
        </Button>
      </div>
      {isError ? (
        <p role="alert" className="px-5 py-4 text-sm text-bad">{unavailable ? t.functionLogs.unavailable : t.functionLogs.loadFailed}</p>
      ) : isLoading ? (
        <div className="m-5 h-16 animate-pulse rounded bg-muted" />
      ) : lines.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <p className="text-[13px] font-medium text-faint">{t.functionLogs.empty}</p>
          <p className="text-xs text-faint">{t.functionLogs.emptyHint}</p>
        </div>
      ) : (
        <>
          <p className="px-5 pt-3 text-xs text-faint">{t.functionLogs.count(lines.length)}</p>
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="text-faint">
                <th className="px-5 py-2 font-medium">{t.functionLogs.time}</th>
                <th className="px-2 py-2 font-medium">{t.functionLogs.stream}</th>
                <th className="px-2 py-2 font-medium">{t.functionLogs.version}</th>
                <th className="px-2 py-2 font-medium">{t.functionLogs.message}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="whitespace-nowrap px-5 py-1.5 text-muted-foreground">{f.dateTime(line.time)}</td>
                  <td className={cn('px-2 py-1.5', line.stream === 'stderr' && 'text-bad', line.stream === 'titan' && 'text-warn')}>{line.stream}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{versionLabel(versions, line.versionId, t)}</td>
                  <td className="whitespace-pre-wrap break-all px-2 py-1.5">{line.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}

export function FunctionDetailPage() {
  const t = useT()
  const f = useFormat()
  const navigate = useNavigate()
  const { functionId } = useParams()
  const [tab, setTab] = useState<Tab>('overview')
  const [uploading, setUploading] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { data: listed, isLoading, isError } = useFunctions()
  const functions = listed ?? []
  const { data: clusters = [] } = useFunctionClusters()
  const versionsQuery = useFunctionVersions(functionId)
  const versions = versionsQuery.data ?? []
  const deleteFunction = useDeleteFunction()

  if (isLoading) {
    return <div className="h-40 max-w-6xl animate-pulse rounded-xl bg-muted" data-testid="function-detail-skeleton" />
  }
  // A failed refetch keeps the page it already shows; only a list never read is an error.
  if (isError && listed === undefined) {
    return <p className="max-w-5xl rounded-lg border border-bad-border bg-bad-soft px-4 py-3 text-sm text-bad">{t.functions.loadFailed}</p>
  }
  const fn = functions.find(x => x.id === functionId)
  if (fn === undefined) {
    return (
      <div className="max-w-5xl">
        <p className="text-sm text-soft-foreground">{t.functionDetail.notFound}</p>
        <Link to="/functions" className="mt-2 inline-block text-sm text-primary-ink hover:underline">{t.functionDetail.backToList}</Link>
      </div>
    )
  }
  const note = functionFailureNote(fn)
  const latest = versions.length > 0 ? versions[0] : undefined

  async function confirmDelete() {
    try {
      await deleteFunction.mutateAsync(fn!.id)
      toast.success(t.functions.deleting)
      navigate('/functions')
    } catch {
      toast.error(t.functions.deleteFailed)
    }
    setDeleting(false)
  }

  return (
    <div className="max-w-6xl space-y-5">
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{fn.name}</h1>
              <Badge variant={functionStateVariant[fn.status] ?? 'default'}>{fn.status}</Badge>
            </div>
            {fn.url !== null && (
              <>
                <a href={fn.url} target="_blank" rel="noreferrer" className="mt-1 block break-all font-mono text-[13px] text-primary-ink hover:underline">{fn.url}</a>
                <p className="mt-1 text-[12.5px] text-muted-foreground">{t.functionDetail.testUrlHint}</p>
              </>
            )}
            {note !== null && <p className="mt-1 text-[13px] text-bad">{note}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="outline" onClick={() => setUploading(true)} disabled={fn.status === 'Deleting'}>
              <Upload className="h-4 w-4" />
              {t.functionVersions.upload}
            </Button>
            {canDeleteFunction(fn) && (
              <Button variant="ghost" size="icon" aria-label={t.functions.deleteFunction(fn.name)} onClick={() => setDeleting(true)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        <div role="tablist" aria-label={t.functionDetail.sections} className="flex gap-1 border-t border-border px-4">
          {tabs(t).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'border-b-2 px-2.5 py-3 text-[13.5px] font-semibold',
                tab === id ? 'border-primary text-primary-ink' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'overview' && (
        <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label={t.functionDetail.details}>
          <h2 className="px-5 py-4 text-[15px] font-semibold">{t.functionDetail.details}</h2>
          <dl className="grid grid-cols-1 sm:grid-cols-2">
            <Fact label={t.functions.url} mono={fn.url !== null}>{fn.url ?? t.functionDetail.noUrlYet}</Fact>
            <Fact label={t.functionDetail.location}>{clusters.find(c => c.id === fn.clusterId)?.name ?? fn.clusterId}</Fact>
            <Fact label={t.functionDetail.runningVersion}>{versionLabel(versions, fn.runningVersionId, t)}</Fact>
            <Fact label={t.functionDetail.deployingVersion}>{versionLabel(versions, fn.deployingVersionId, t)}</Fact>
            <Fact label={t.functions.created}>{f.date(fn.createdAt)}</Fact>
          </dl>
        </section>
      )}

      {tab === 'versions' && (
        <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label={t.functionDetail.tabVersions}>
          <p className="border-b border-border px-5 py-3 text-xs text-faint">{t.functionVersions.keptHint}</p>
          <VersionsPanel fn={fn} versions={versions} isLoading={versionsQuery.isLoading} isError={versionsQuery.isError} />
        </section>
      )}

      {tab === 'logs' && (
        <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label={t.functionDetail.tabLogs}>
          <LogsPanel fn={fn} versions={versions} />
        </section>
      )}

      {tab === 'domains' && (
        <section className="overflow-hidden rounded-xl border border-border bg-card" aria-label={t.functionDetail.tabDomains}>
          <FunctionDomainsPanel functionId={fn.id} />
        </section>
      )}

      {uploading && (
        <FunctionUploadModal
          open={uploading}
          onOpenChange={setUploading}
          target={{ functionId: fn.id }}
          initial={latest === undefined ? undefined : draftFromVersion(latest)}
          keepable={latest === undefined ? undefined : { versionId: latest.id, number: latest.number }}
        />
      )}
      <DeleteConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        name={fn.name}
        onConfirm={confirmDelete}
        loading={deleteFunction.isPending}
        note={t.functions.deleteNote}
      />
    </div>
  )
}
