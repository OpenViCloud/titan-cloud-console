import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n/LanguageContext'

// titan-ops features/vm/design.md#vm-page — the two ways to SSH into this VM, as commands ready to copy: through the
// CLI, which needs no public address, and straight to the VM's public IPv6.

function CommandRow({ label, command, copyName, absent, hint }: {
  label: string
  command: string | null
  copyName: string
  absent: string
  hint: React.ReactNode
}) {
  const t = useT()

  function copy(text: string) {
    navigator.clipboard.writeText(text).then(
      () => toast.success(t.vmConnect.copied),
      () => toast.error(t.vmConnect.copyFailed),
    )
  }

  return (
    <div className="border-t border-border px-5 py-4">
      <h3 className="text-[12px] text-faint">{label}</h3>
      {command === null ? (
        <p className="mt-1 font-medium">{absent}</p>
      ) : (
        <div className="mt-1 flex items-start gap-2">
          <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-popover px-3 py-2 font-mono text-[13px]">
            {command}
          </code>
          <Button type="button" size="sm" variant="outline" aria-label={copyName} onClick={() => copy(command)}>
            {t.vmConnect.copy}
          </Button>
        </div>
      )}
      <p className="mt-1.5 text-[12.5px] text-muted-foreground">{hint}</p>
    </div>
  )
}

export function VmConnectPanel({ name, publicIpv6Address, networkHasPublicIpv6 }: {
  name: string
  publicIpv6Address: string | null | undefined
  networkHasPublicIpv6: boolean
}) {
  const t = useT()
  let ipv6Command: string | null = null
  if (typeof publicIpv6Address === 'string') {
    ipv6Command = `ssh ubuntu@${publicIpv6Address}`
  }
  // As the Public IPv6 fact above it reads: a network with a /64 is waiting for the address, one without has none.
  let noIpv6 = t.vmDetail.notEnabled
  if (networkHasPublicIpv6) {
    noIpv6 = '—'
  }

  return (
    <section aria-label={t.vmConnect.title} className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="px-5 py-4">
        <h2 className="text-[15px] font-semibold">{t.vmConnect.title}</h2>
        <p className="mt-1 text-[12.5px] text-muted-foreground">{t.vmConnect.keyHint}</p>
      </div>
      <CommandRow
        label={t.vmConnect.cliLabel}
        command={`openvicloud vm ssh ${name}`}
        copyName={t.vmConnect.copyCli}
        absent="—"
        hint={
          <>
            {t.vmConnect.cliHintBefore}
            <a href={t.vmConnect.cliGuideUrl} target="_blank" rel="noreferrer" className="text-primary-ink underline-offset-2 hover:underline">
              {t.vmConnect.cliGuide}
            </a>
            {t.vmConnect.cliHintAfter}
          </>
        }
      />
      <CommandRow
        label={t.vmConnect.ipv6Label}
        command={ipv6Command}
        copyName={t.vmConnect.copyIpv6}
        absent={noIpv6}
        hint={t.vmConnect.ipv6Hint}
      />
    </section>
  )
}
