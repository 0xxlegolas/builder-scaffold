import type { Transaction } from '@mysten/sui/transactions'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { client } from './config'
import type { AppSigner } from './signer'

export interface Status {
  ok: boolean
  text: string
}

/**
 * Simulate a transaction, then sign and send it, and refresh every read.
 * `after` runs with the digest once it succeeds.
 */
export function useRun(signer?: AppSigner) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<Status>()
  const [busy, setBusy] = useState(false)

  async function run(
    label: string,
    build: () => Promise<Transaction | undefined> | Transaction,
    after?: (digest: string) => Promise<void>,
  ): Promise<boolean> {
    if (!signer) return false
    setBusy(true)
    setStatus(undefined)
    try {
      const tx = await build()
      if (!tx) return false
      tx.setSender(signer.address)
      const dryRun = await client.simulateTransaction({ transaction: tx })
      if (dryRun.$kind === 'FailedTransaction') {
        throw new Error(
          dryRun.FailedTransaction.status.error?.message ??
            'the transaction would fail',
        )
      }
      const fresh = await build()
      if (!fresh) return false
      const digest = await signer.run(fresh)
      await after?.(digest)
      setStatus({ ok: true, text: `${label}: done (${digest})` })
      return true
    } catch (e) {
      const reason = (e as Error).message
        .replace(/^MoveAbort in \d+\w+ command, /, '')
        .replace(/, in '.*$/, '')
      setStatus({ ok: false, text: `${label} refused: ${reason}` })
      return false
    } finally {
      setBusy(false)
      await queryClient.invalidateQueries()
    }
  }

  return { run, busy, status }
}

export function StatusLine({ status }: { status?: Status }) {
  if (!status) return null
  return (
    <section className={status.ok ? 'ok' : 'bad'}>
      <span className="mono">{status.text}</span>
    </section>
  )
}

/** "3h 12m", "45s", or "expired". */
export function timeLeft(dueMs: bigint, now: number): string {
  const s = Math.floor((Number(dueMs) - now) / 1000)
  if (s <= 0) return 'expired'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`
}
