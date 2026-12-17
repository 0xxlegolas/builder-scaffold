import { useQuery } from '@tanstack/react-query'
import {
  describeAmount,
  disableOffer,
  enableOffer,
  hockAction,
  itemBalances,
  kg,
  offers,
  openTickets,
  ownerActionNames,
} from 'frontier-hock-scripts/world'
import { client, config } from './config'
import type { AppSigner } from './signer'
import { StatusLine, timeLeft, useRun } from './useRun'

const { world, station, items, hockPackage } = config

export function Owner({ signer }: { signer: AppSigner }) {
  const { run, busy, status } = useRun(signer)

  const view = useQuery({
    queryKey: ['owner', signer.address],
    refetchInterval: 5_000,
    queryFn: async () => {
      const [stock, actions, tickets] = await Promise.all([
        itemBalances(
          client,
          world,
          signer.address,
          station.entity,
          station.inventory,
          [items.core, items.fuel],
        ),
        ownerActionNames(client, world, signer.address, station.entity),
        openTickets(config.graphqlUrl, hockPackage),
      ])
      return {
        stock,
        actions,
        tickets: tickets.filter((t) => t.station === station.entity),
      }
    },
  })

  const v = view.data
  const now = Date.now()
  const all = offers(items)
  const live = v?.tickets.filter((t) => Number(t.dueMs) > now) ?? []
  const owed = live.reduce(
    (sum, t) =>
      sum + (all.find((o) => o.name === t.offer)?.collateral.quantity ?? 0n),
    0n,
  )
  const forfeited = (v?.stock[0] ?? 0n) - owed

  return (
    <>
      <section>
        <h2>Station stock</h2>
        <div className="row">
          <span>Fuel to lend</span>
          <b>{v ? kg(v.stock[1]) : '…'}</b>
        </div>
        <div className="row">
          <span>Drive cores held</span>
          <b>{v?.stock[0]?.toString() ?? '…'}</b>
        </div>
        <div className="row">
          <span>…owed back on live tickets</span>
          <b>{v ? owed.toString() : '…'}</b>
        </div>
        <div className="row">
          <span>…yours to keep (expired or unclaimed)</span>
          <b className={forfeited < 0n ? 'bad' : ''}>
            {v ? forfeited.toString() : '…'}
          </b>
        </div>
        <p className="muted">
          You can always withdraw collateral with your owner cap. If you take
          cores that live tickets are owed, those redeems will fail: players can
          see these numbers too.
        </p>
      </section>

      <section>
        <h2>Offers</h2>
        <div className="grid">
          {all.map((offer) => {
            const enabled = v?.actions.includes(hockAction(offer.name)) ?? false
            return (
              <div className="offer" key={offer.name}>
                <h3>
                  {offer.label} {enabled ? '' : '(off)'}
                </h3>
                <ul className="muted">
                  <li>Hock {describeAmount(offer.collateral, items)}</li>
                  <li>Lend {describeAmount(offer.loan, items)}</li>
                  <li>Repay {describeAmount(offer.repay, items)}</li>
                </ul>
                {enabled ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(`Remove ${offer.name}`, () =>
                        disableOffer(
                          client,
                          world,
                          signer.address,
                          station,
                          offer.name,
                        ),
                      )
                    }
                  >
                    Remove offer
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      run(`Enable ${offer.name}`, () =>
                        enableOffer(
                          client,
                          world,
                          signer.address,
                          station,
                          hockPackage,
                          offer,
                        ),
                      )
                    }
                  >
                    Enable offer
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section>
        <h2>Open tickets</h2>
        {v && v.tickets.length === 0 && (
          <p className="muted">No open tickets.</p>
        )}
        {v?.tickets.map((t) => (
          <div className="row" key={t.id}>
            <span className="mono">
              {t.offer} · {t.holder ? `${t.holder.slice(0, 10)}…` : 'unknown'}
            </span>
            <b>{timeLeft(t.dueMs, now)}</b>
          </div>
        ))}
      </section>

      <StatusLine status={status} />
    </>
  )
}
