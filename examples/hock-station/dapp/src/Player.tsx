import { useQuery } from '@tanstack/react-query'
import {
  buildBurn,
  buildHock,
  buildRedeem,
  buildSendTicket,
  describeAmount,
  findDockedShip,
  hockAction,
  itemBalances,
  kg,
  offers,
  ownerActionNames,
  prepareShip,
  SHIP_DEPOSIT,
  SHIP_WITHDRAW,
  ticketsOf,
} from 'frontier-hock-scripts/world'
import { useEffect, useState } from 'react'
import { client, config } from './config'
import type { AppSigner } from './signer'
import { StatusLine, timeLeft, useRun } from './useRun'

const { world, station, items, hockPackage } = config

function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

export function Player({ signer }: { signer: AppSigner }) {
  const { run, busy, status } = useRun(signer)
  const now = useNow()
  const [sendTo, setSendTo] = useState<Record<string, string>>({})

  const ship = useQuery({
    queryKey: ['ship', signer.address],
    queryFn: async () =>
      (await findDockedShip(
        client,
        world,
        signer.address,
        station.entity,
        config.shipInventory,
      )) ?? null,
  })

  const view = useQuery({
    queryKey: ['view', signer.address, ship.data?.entity],
    enabled: !!ship.data,
    queryFn: async () => {
      const s = ship.data
      if (!s) throw new Error('no ship')
      const keys = [items.core, items.fuel]
      const [cargo, stationActions, shipActions, tickets] = await Promise.all([
        itemBalances(
          client,
          world,
          signer.address,
          s.entity,
          s.inventory,
          keys,
        ),
        ownerActionNames(client, world, signer.address, station.entity),
        ownerActionNames(client, world, signer.address, s.entity),
        ticketsOf(client, hockPackage, signer.address),
      ])
      return {
        cargo,
        stationActions,
        ready:
          shipActions.includes(SHIP_WITHDRAW) &&
          shipActions.includes(SHIP_DEPOSIT),
        tickets: tickets.filter((t) => t.station === station.entity),
      }
    },
  })

  if (ship.isLoading) return <section>Looking for your ship…</section>
  if (ship.error) return <section className="bad">{String(ship.error)}</section>
  if (!ship.data) {
    return (
      <section>
        No ship of yours is docked at this station. Dock one in the game, then
        reload.
      </section>
    )
  }
  const myShip = ship.data
  const v = view.data
  const all = offers(items)
  const live = v
    ? all.filter((o) => v.stationActions.includes(hockAction(o.name)))
    : []

  return (
    <>
      <section>
        <h2>Your ship</h2>
        <div className="row">
          <span>Drive cores</span>
          <b>{v?.cargo[0]?.toString() ?? '…'}</b>
        </div>
        <div className="row">
          <span>Fuel</span>
          <b>{v ? kg(v.cargo[1]) : '…'}</b>
        </div>
        <div className="muted mono">{myShip.entity}</div>
      </section>

      {v && !v.ready && (
        <section>
          <h2>Prepare your ship</h2>
          <p className="muted">
            Hocking moves cargo out of and into your ship, so it needs two owner
            actions. You enable them once.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run('Preparing the ship', () =>
                prepareShip(client, world, signer.address, myShip),
              )
            }
          >
            Enable cargo actions
          </button>
        </section>
      )}

      <section>
        <h2>Loans on offer</h2>
        {v && live.length === 0 && (
          <p className="muted">The station has no offers right now.</p>
        )}
        <div className="grid">
          {live.map((offer) => (
            <div className="offer" key={offer.name}>
              <h3>{offer.label}</h3>
              <ul className="muted">
                <li>Hock {describeAmount(offer.collateral, items)}</li>
                <li>Get {describeAmount(offer.loan, items)} now</li>
                <li>
                  Repay {describeAmount(offer.repay, items)} within{' '}
                  {timeLeft(BigInt(now) + offer.termMs, now)}
                </li>
              </ul>
              <button
                type="button"
                disabled={busy || !v?.ready}
                onClick={() =>
                  run(`Hock (${offer.name})`, () =>
                    buildHock(client, world, signer.address, {
                      hockPackage,
                      station: station.entity,
                      offer,
                      ship: myShip,
                    }),
                  )
                }
              >
                Hock
              </button>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2>Your pawn tickets</h2>
        {v && v.tickets.length === 0 && (
          <p className="muted">You hold no tickets for this station.</p>
        )}
        <div className="grid">
          {v?.tickets.map((t) => {
            const offer = all.find((o) => o.name === t.offer)
            const expired = Number(t.dueMs) <= now
            return (
              <div className="ticket" key={t.id}>
                <h3>{offer?.label ?? t.offer}</h3>
                <div className="row">
                  <span>Time left</span>
                  <b className={expired ? 'bad' : ''}>
                    {timeLeft(t.dueMs, now)}
                  </b>
                </div>
                {offer && (
                  <div className="row">
                    <span>Repay</span>
                    <b>{describeAmount(offer.repay, items)}</b>
                  </div>
                )}
                <div className="muted mono">{t.id}</div>
                <div className="actions">
                  {expired ? (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        run('Burn ticket', () => buildBurn(hockPackage, t.id))
                      }
                    >
                      Burn
                    </button>
                  ) : (
                    offer && (
                      <button
                        type="button"
                        disabled={busy || !v.ready}
                        onClick={() =>
                          run(`Redeem (${offer.name})`, () =>
                            buildRedeem(
                              client,
                              world,
                              signer.address,
                              {
                                hockPackage,
                                station: station.entity,
                                offer,
                                ship: myShip,
                              },
                              t.id,
                            ),
                          )
                        }
                      >
                        Redeem
                      </button>
                    )
                  )}
                </div>
                {!expired && (
                  <div className="actions">
                    <input
                      placeholder="Send to address 0x…"
                      value={sendTo[t.id] ?? ''}
                      onChange={(e) =>
                        setSendTo({ ...sendTo, [t.id]: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || !sendTo[t.id]}
                      onClick={() =>
                        run('Send ticket', () =>
                          buildSendTicket(t.id, sendTo[t.id].trim()),
                        )
                      }
                    >
                      Send
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <StatusLine status={status} />
    </>
  )
}
