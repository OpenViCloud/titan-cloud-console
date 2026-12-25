import { useState, type FormEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import {
  useAddFunctionHostname, useDeleteFunctionHostname, useFunctionHostnames, type FunctionHostname,
} from '@/hooks/useFunctionHostnames'
import { canDeleteFunctionHostname, functionHostnameFailureNote, functionHostnameStateVariant } from '@/lib/functionHostnameState'
import { functionHostnameErrorText } from '@/lib/functionErrors'
import { useFormat, useT } from '@/i18n/LanguageContext'

// The API takes 254 characters at most; the name rules themselves are the server's.
const HOSTNAME_MAX = 254

function AddHostnameForm({ functionId }: { functionId: string }) {
  const t = useT()
  const [hostname, setHostname] = useState('')
  const [error, setError] = useState('')
  const add = useAddFunctionHostname(functionId)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const name = hostname.trim()
    if (name === '') return
    setError('')
    try {
      await add.mutateAsync(name)
      toast.success(t.functionDomains.added)
      setHostname('')
    } catch (err) {
      setError(functionHostnameErrorText(err, t))
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 border-b border-border px-5 py-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[13px] text-soft-foreground">
          {t.functionDomains.hostname}
          <Input
            className="h-8 w-72 font-mono text-[13px]"
            placeholder={t.functionDomains.placeholder}
            maxLength={HOSTNAME_MAX}
            value={hostname}
            onChange={e => setHostname(e.target.value)}
          />
        </label>
        <Button type="submit" size="sm" disabled={add.isPending || hostname.trim() === ''}>
          {t.functionDomains.add}
        </Button>
      </div>
      {error !== '' && <p role="alert" className="text-[13px] text-bad">{error}</p>}
      <p className="text-xs text-faint">{t.functionDomains.hint}</p>
    </form>
  )
}

export function FunctionDomainsPanel({ functionId }: { functionId: string }) {
  const t = useT()
  const f = useFormat()
  const [deleteTarget, setDeleteTarget] = useState<FunctionHostname | null>(null)
  const { data: hostnames = [], isLoading, isError } = useFunctionHostnames(functionId)
  const remove = useDeleteFunctionHostname(functionId)

  async function confirmDelete() {
    if (deleteTarget === null) return
    try {
      await remove.mutateAsync(deleteTarget.id)
      toast.success(t.functionDomains.deleting)
    } catch {
      toast.error(t.functionDomains.deleteFailed)
    }
    setDeleteTarget(null)
  }

  return (
    <div>
      <AddHostnameForm functionId={functionId} />
      {isError ? (
        <p className="px-5 py-4 text-sm text-bad">{t.functionDomains.loadFailed}</p>
      ) : isLoading ? (
        <div className="m-5 h-16 animate-pulse rounded bg-muted" />
      ) : hostnames.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <p className="text-[13px] font-medium text-faint">{t.functionDomains.empty}</p>
          <p className="text-xs text-faint">{t.functionDomains.emptyHint}</p>
        </div>
      ) : (
        <table className="w-full text-left text-[13px]">
          <thead>
            <tr className="text-xs text-faint">
              <th className="px-5 py-2 font-medium">{t.functionDomains.hostname}</th>
              <th className="px-2 py-2 font-medium">{t.functionDomains.status}</th>
              <th className="px-2 py-2 font-medium">{t.functionDomains.cnameTarget}</th>
              <th className="px-2 py-2 font-medium">{t.functionDomains.created}</th>
              <th className="px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {hostnames.map(row => {
              const note = functionHostnameFailureNote(row)
              return (
                <tr key={row.id} className="border-t border-border align-top" data-testid={`hostname-${row.hostname}`}>
                  <td className="px-5 py-2.5">
                    <span className="break-all font-mono">{row.hostname}</span>
                    {note !== null && <p className="mt-0.5 text-xs text-bad">{note}</p>}
                  </td>
                  <td className="px-2 py-2.5">
                    <Badge variant={functionHostnameStateVariant[row.status] ?? 'default'}>{row.status}</Badge>
                  </td>
                  <td className="break-all px-2 py-2.5 font-mono">
                    {row.cnameTarget ?? <span className="font-sans text-faint">{t.functionDomains.noTarget}</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-2.5 text-muted-foreground">{f.date(row.createdAt)}</td>
                  <td className="px-5 py-1.5 text-right">
                    {canDeleteFunctionHostname(row) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t.functionDomains.deleteHostname(row.hostname)}
                        onClick={() => setDeleteTarget(row)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <DeleteConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={open => { if (!open) setDeleteTarget(null) }}
        name={deleteTarget?.hostname ?? ''}
        onConfirm={confirmDelete}
        loading={remove.isPending}
        note={t.functionDomains.deleteNote}
      />
    </div>
  )
}
