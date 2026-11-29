import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, SquareFunction, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { FunctionUploadModal } from '@/components/function/FunctionUploadModal'
import { useDeleteFunction, useFunctionClusters, useFunctions, type CloudFunction } from '@/hooks/useFunctions'
import { canDeleteFunction, functionFailureNote, functionStateVariant } from '@/lib/functionState'
import { useFormat, useT } from '@/i18n/LanguageContext'

export function FunctionsPage() {
  const t = useT()
  const f = useFormat()
  const navigate = useNavigate()
  const { data: clusters, isLoading: clustersLoading, isError: clustersFailed } = useFunctionClusters()
  const { data: listed, isLoading, isError } = useFunctions()
  const functions = listed ?? []
  // A failed refetch keeps the rows already shown; only a list never read is an error.
  const listFailed = isError && listed === undefined
  const deleteFunction = useDeleteFunction()
  const [creating, setCreating] = useState(false)
  const [toDelete, setToDelete] = useState<CloudFunction | null>(null)

  if ((clustersFailed && clusters === undefined) || (!clustersLoading && (clusters === undefined || clusters.length === 0))) {
    return (
      <div className="max-w-5xl">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{t.functions.title}</h1>
        <p className="mt-3 text-sm text-soft-foreground">{clustersFailed ? t.functions.catalogFailed : t.functions.notAvailable}</p>
      </div>
    )
  }

  async function confirmDelete() {
    if (toDelete === null) {
      return
    }
    try {
      await deleteFunction.mutateAsync(toDelete.id)
      toast.success(t.functions.deleting)
    } catch {
      toast.error(t.functions.deleteFailed)
    }
    setToDelete(null)
  }

  return (
    <div className="max-w-5xl">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{t.functions.title}</h1>
          <p className="mt-1 text-[13px] text-faint">{t.functions.subtitle}</p>
        </div>
        <Button onClick={() => setCreating(true)} disabled={clustersLoading}>
          <Plus className="h-4 w-4" />
          {t.functions.create}
        </Button>
      </div>

      {listFailed && (
        <p className="mb-4 rounded-lg border border-bad-border bg-bad-soft px-4 py-3 text-sm text-bad">{t.functions.loadFailed}</p>
      )}

      {!listFailed && (
        <div className="overflow-hidden rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.functions.name}</TableHead>
                <TableHead>{t.functions.status}</TableHead>
                <TableHead>{t.functions.url}</TableHead>
                <TableHead>{t.functions.created}</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 2 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={5}><div className="h-3 w-full animate-pulse rounded bg-muted" /></TableCell>
                  </TableRow>
                ))
              ) : functions.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={5} className="py-16 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-lg border border-border text-faint">
                        <SquareFunction className="h-5 w-5" strokeWidth={1.5} />
                      </div>
                      <p className="text-[13px] font-medium text-faint">{t.functions.empty}</p>
                      <p className="text-xs text-faint">{t.functions.emptyHint}</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                functions.map(fn => {
                  const note = functionFailureNote(fn)
                  return (
                    <TableRow key={fn.id}>
                      <TableCell className="text-[13px] font-medium">
                        <Link to={`/functions/${fn.id}`} className="text-foreground hover:underline">{fn.name}</Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant={functionStateVariant[fn.status] ?? 'default'}>{fn.status}</Badge>
                        {note !== null && <p className="mt-1 max-w-xs text-xs text-bad" title={note}>{t.functions.lastFailure}</p>}
                      </TableCell>
                      <TableCell className="break-all font-mono text-xs text-soft-foreground">
                        {fn.url === null ? '—' : <a href={fn.url} target="_blank" rel="noreferrer" className="hover:underline">{fn.url}</a>}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{f.date(fn.createdAt)}</TableCell>
                      <TableCell>
                        {canDeleteFunction(fn) && (
                          <Button variant="ghost" size="icon" aria-label={t.functions.deleteFunction(fn.name)} onClick={() => setToDelete(fn)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <FunctionUploadModal open={creating} onOpenChange={setCreating} onDone={id => navigate(`/functions/${id}`)} />
      <DeleteConfirmDialog
        open={toDelete !== null}
        onOpenChange={open => { if (!open) { setToDelete(null) } }}
        name={toDelete === null ? '' : toDelete.name}
        onConfirm={confirmDelete}
        loading={deleteFunction.isPending}
        note={t.functions.deleteNote}
      />
    </div>
  )
}
