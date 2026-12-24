import { useState } from 'react'
import { KeySquare, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { AxiosError } from 'axios'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { useFunctionClusters } from '@/hooks/useFunctions'
import {
  useAddFunctionSecretVersion, useCreateFunctionSecret, useDeleteFunctionSecret, useFunctionSecrets, type FunctionSecret,
} from '@/hooks/useFunctionSecrets'
import { useFormat, useT } from '@/i18n/LanguageContext'
import { refusedInputText } from '@/lib/refusedInput'
import type { Messages } from '@/i18n/en'

// titan-ops features/ovc-function/design.md#function-secrets: the names of FunctionSecret.cs, a value of 1 to 4096 UTF-8 bytes.
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const NAME_MAX = 128
const VALUE_MAX_BYTES = 4096

function serverText(err: unknown, t: Messages): string {
  const res = (err as AxiosError<{ code?: string; title?: string }>).response
  const code = res?.data?.code
  switch (code) {
    case 'FUNCTION_SECRET_EXISTS': return t.functionSecrets.exists
    case 'FUNCTION_SECRET_QUOTA_EXCEEDED': return t.functionSecrets.quotaExceeded
    case 'TENANT_SUSPENDED': return t.functionErrors.tenantSuspended
    // The server's message names the functions that still read it.
    case 'FUNCTION_SECRET_IN_USE': return res?.data?.title ? `${t.functionSecrets.inUse}: ${res.data.title}` : t.functionSecrets.inUse
    default: return refusedInputText(err, t) ?? t.functionErrors.generic
  }
}

function valueProblem(value: string, t: Messages): string | null {
  if (value === '') return t.functionSecrets.valueRequired
  if (new TextEncoder().encode(value).length > VALUE_MAX_BYTES) return t.functionSecrets.valueTooLong
  return null
}

// The value field: multi-line so a PEM key fits, masked while typed in a browser that supports -webkit-text-security
// (one that does not shows the text), never filled from anything the portal kept.
function ValueField({ id, value, onChange, disabled }: { id: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <textarea
      id={id}
      rows={3}
      spellCheck={false}
      autoComplete="off"
      value={value}
      onChange={e => onChange(e.target.value)}
      disabled={disabled}
      className="w-full rounded-md border border-border bg-card px-3 py-2 font-mono text-xs text-foreground [-webkit-text-security:disc] focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-40"
    />
  )
}

/** Create (name + value) when `secret` is absent; a new value for `secret` otherwise. */
function SecretDialog({ open, onOpenChange, secret }: { open: boolean; onOpenChange: (open: boolean) => void; secret: FunctionSecret | null }) {
  const t = useT()
  const create = useCreateFunctionSecret()
  const addVersion = useAddFunctionSecretVersion()
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const pending = create.isPending || addVersion.isPending

  // The value leaves the page with the request: the field and each mutation's variables are cleared.
  function close() {
    setName('')
    setValue('')
    setError('')
    create.reset()
    addVersion.reset()
    onOpenChange(false)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (secret === null) {
      const trimmed = name.trim()
      if (trimmed === '') { setError(t.functionSecrets.nameRequired); return }
      if (trimmed.length > NAME_MAX || !NAME.test(trimmed)) { setError(t.functionSecrets.nameInvalid); return }
    }
    const problem = valueProblem(value, t)
    if (problem !== null) { setError(problem); return }
    setError('')
    try {
      if (secret === null) {
        await create.mutateAsync({ name: name.trim(), value })
        toast.success(t.functionSecrets.created_)
      } else {
        const { version } = await addVersion.mutateAsync({ name: secret.name, value })
        toast.success(t.functionSecrets.versionAdded(version))
      }
      close()
    } catch (err) {
      // An answer clears the value. No answer (the network failed, or the first request still runs:
      // IDEMPOTENCY_IN_PROGRESS) keeps it, with the Idempotency-Key, so a retry sends the same request again and replays
      // the first answer instead of failing on a different body under that key (lib/idempotency.ts).
      const res = (err as AxiosError<{ code?: string }>).response
      if (res !== undefined && res.data?.code !== 'IDEMPOTENCY_IN_PROGRESS') {
        setValue('')
        create.reset()
        addVersion.reset()
      }
      setError(serverText(err, t))
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !pending) { close() } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{secret === null ? t.functionSecrets.createTitle : t.functionSecrets.newValueFor(secret.name)}</DialogTitle>
          <DialogDescription>{secret === null ? t.functionSecrets.createDescription : t.functionSecrets.newValueDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          {secret === null && (
            <div className="space-y-1.5">
              <label htmlFor="secret-name" className="text-[13px] font-medium text-soft-foreground">{t.functionSecrets.name}</label>
              <Input id="secret-name" placeholder={t.functionSecrets.namePlaceholder} value={name}
                onChange={e => setName(e.target.value)} disabled={pending} autoFocus className="font-mono" />
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="secret-value" className="text-[13px] font-medium text-soft-foreground">
              {secret === null ? t.functionSecrets.value : t.functionSecrets.newValue}
            </label>
            <ValueField id="secret-value" value={value} onChange={setValue} disabled={pending} />
          </div>
          {error && <p role="alert" className="rounded-md border border-bad-border bg-bad-soft px-3 py-2 text-xs text-bad">{error}</p>}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={pending} onClick={close}>{t.common.cancel}</Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? t.functionSecrets.saving : secret === null ? t.functionSecrets.create : t.functionSecrets.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function FunctionSecretsPage() {
  const t = useT()
  const f = useFormat()
  const { data: clusters, isLoading: clustersLoading, isError: clustersFailed } = useFunctionClusters()
  const { data: listed, isLoading, isError } = useFunctionSecrets()
  const secrets = listed ?? []
  // A failed refetch keeps the rows already shown; only a list never read is an error.
  const listFailed = isError && listed === undefined
  const remove = useDeleteFunctionSecret()
  const [dialog, setDialog] = useState<{ secret: FunctionSecret | null } | null>(null)
  const [toDelete, setToDelete] = useState<FunctionSecret | null>(null)

  if (!clustersLoading && (clusters === undefined || clusters.length === 0)) {
    return (
      <div className="max-w-5xl">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{t.functionSecrets.title}</h1>
        <p className="mt-3 text-sm text-soft-foreground">{clustersFailed ? t.functions.catalogFailed : t.functions.notAvailable}</p>
      </div>
    )
  }

  async function confirmDelete() {
    if (toDelete === null) {
      return
    }
    try {
      await remove.mutateAsync(toDelete.name)
      toast.success(t.functionSecrets.deleted)
    } catch (err) {
      const code = (err as AxiosError<{ code?: string }>).response?.data?.code
      toast.error(code === undefined ? t.functionSecrets.deleteFailed : serverText(err, t))
    }
    setToDelete(null)
  }

  return (
    <div className="max-w-5xl">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{t.functionSecrets.title}</h1>
          <p className="mt-1 text-[13px] text-faint">{t.functionSecrets.subtitle}</p>
        </div>
        <Button onClick={() => setDialog({ secret: null })}>
          <Plus className="h-4 w-4" />
          {t.functionSecrets.create}
        </Button>
      </div>

      {listFailed && (
        <p className="mb-4 rounded-lg border border-bad-border bg-bad-soft px-4 py-3 text-sm text-bad">{t.functionSecrets.loadFailed}</p>
      )}

      {!listFailed && (
        <div className="overflow-hidden rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.functionSecrets.name}</TableHead>
                <TableHead>{t.functionSecrets.latestVersion}</TableHead>
                <TableHead>{t.functionSecrets.usedBy}</TableHead>
                <TableHead>{t.functionSecrets.created}</TableHead>
                <TableHead className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 2 }).map((_, i) => (
                  <TableRow key={i}><TableCell colSpan={5}><div className="h-3 w-full animate-pulse rounded bg-muted" /></TableCell></TableRow>
                ))
              ) : secrets.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={5} className="py-16 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-lg border border-border text-faint">
                        <KeySquare className="h-5 w-5" strokeWidth={1.5} />
                      </div>
                      <p className="text-[13px] font-medium text-faint">{t.functionSecrets.empty}</p>
                      <p className="text-xs text-faint">{t.functionSecrets.emptyHint}</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                secrets.map(secret => (
                  <TableRow key={secret.name}>
                    <TableCell className="font-mono text-[13px] font-medium text-foreground">{secret.name}</TableCell>
                    <TableCell className="text-xs text-soft-foreground">{secret.latestVersion}</TableCell>
                    <TableCell className="text-xs text-soft-foreground">
                      {secret.usedBy.length === 0 ? t.functionSecrets.notUsed : (
                        <ul className="space-y-0.5">
                          {secret.usedBy.map(use => (
                            <li key={use.versionId}>
                              {t.functionSecrets.use(use.functionName, use.versionNumber, use.secretVersion)}
                              {use.running && <span className="ml-1 text-ok">· {t.functionSecrets.running}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{f.date(secret.createdAt)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" aria-label={t.functionSecrets.newValueAction(secret.name)}
                        onClick={() => setDialog({ secret })}>
                        {t.functionSecrets.newValue}
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={t.functionSecrets.deleteSecret(secret.name)} onClick={() => setToDelete(secret)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {dialog !== null && <SecretDialog open onOpenChange={open => { if (!open) { setDialog(null) } }} secret={dialog.secret} />}
      <DeleteConfirmDialog
        open={toDelete !== null}
        onOpenChange={open => { if (!open) { setToDelete(null) } }}
        name={toDelete === null ? '' : toDelete.name}
        onConfirm={confirmDelete}
        loading={remove.isPending}
        note={t.functionSecrets.deleteNote}
      />
    </div>
  )
}
