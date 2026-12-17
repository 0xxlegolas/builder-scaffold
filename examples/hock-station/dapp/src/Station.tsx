/**
 * One view for everyone. What it shows depends on who is connected:
 * - anyone: the station's offers and stock
 * - a pilot with a ship docked here: hock, and their tickets (redeem, send, burn)
 * - the station's owner: publish the package once, create and remove offers,
 *   and the open tickets against the collateral held
 */
import { useQuery } from '@tanstack/react-query'
import {
  buildBurn,
  buildCreateDisplay,
  buildHock,
  buildPublish,
  buildRedeem,
  buildSendTicket,
  describeAmount,
  disableOffer,
  enableOffer,
  findDockedShip,
  inventoryOf,
  itemBalances,
  type LiveOffer,
  type Offer,
  openTickets,
  ownerActionNames,
  ownerCharacter,
  prepareShip,
  publishedHock,
  readOffers,
  SHIP_DEPOSIT,
  SHIP_WITHDRAW,
  ticketsOf,
} from 'frontier-hock-scripts/world'
import { useEffect, useState } from 'react'
import { client, config, itemId, stationId, tenant } from './config'
import type { AppSigner } from './signer'
import { StatusLine, timeLeft, useRun } from './useRun'

const { world, itemNames } = config
/** Reads need a sender; any address works. */
const READER =
  '0x0000000000000000000000000000000000000000000000000000000000000000'
const savedPackageKey = `hock-package:${stationId}`

function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

const amount = (o: Offer['loan']) => describeAmount(o, itemNames)

export function Station({ signer }: { signer?: AppSigner }) {
  const { run, busy, status } = useRun(signer)
  const now = useNow()
  const me = signer?.address ?? READER

  const station = useQuery({
    queryKey: ['station'],
    refetchInterval: 10_000,
    queryFn: async () => {
      const inventory = await inventoryOf(config.graphqlUrl, stationId)
      const offers = await readOffers(client, world, me, stationId, tenant)
      const types = new Map<string, Offer['loan']['key']>()
      for (const o of offers) {
        for (const item of [o.collateral, o.loan]) {
          types.set(`${item.key.typeId}:${item.key.variantId}`, item.key)
        }
      }
      const keys = [...types.values()]
      const stock =
        inventory === undefined || !keys.length
          ? []
          : await itemBalances(client, world, me, stationId, inventory, keys)
      return {
        inventory,
        offers,
        stock: keys.map((key, i) => ({ key, quantity: stock[i] ?? 0n })),
      }
    },
  })

  const hockPackage =
    station.data?.offers[0]?.hockPackage ??
    localStorage.getItem(savedPackageKey) ??
    config.hockPackage

  const role = useQuery({
    queryKey: ['role', me, hockPackage],
    enabled: !!signer,
    queryFn: async () => {
      const [character, ship, tickets] = await Promise.all([
        ownerCharacter(client, world, me, stationId),
        findDockedShip(client, world, config.graphqlUrl, me, stationId),
        hockPackage ? ticketsOf(client, hockPackage, me) : [],
      ])
      const shipActions = ship
        ? await ownerActionNames(client, world, me, ship.entity)
        : []
      return {
        ownerCharacter: character,
        ship,
        shipReady:
          shipActions.includes(SHIP_WITHDRAW) &&
          shipActions.includes(SHIP_DEPOSIT),
        tickets: tickets.filter((t) => t.station === stationId),
      }
    },
  })

  const s = station.data
  const r = role.data
  const isOwner = !!r?.ownerCharacter

  if (station.isLoading) return <section>Reading the station…</section>
  if (station.error || s?.inventory === undefined) {
    return (
      <section className="bad">
        Assembly {itemId} ({tenant}) has no inventory this dApp can use.
        <div className="muted mono">{String(station.error ?? stationId)}</div>
      </section>
    )
  }

  return (
    <>
      <section>
        <h2>Station {itemId}</h2>
        {s.stock.map((item) => (
          <div className="row" key={`${item.key.typeId}:${item.key.variantId}`}>
            <span>In stock</span>
            <b>{amount(item)}</b>
          </div>
        ))}
        <div className="muted mono">{stationId}</div>
        {!signer && (
          <p className="muted">Connect your wallet to borrow or manage.</p>
        )}
        {signer && r && !r.ship && !isOwner && (
          <p className="muted">Dock a ship here to borrow.</p>
        )}
      </section>

      {r?.ship && !r.shipReady && (
        <section>
          <h2>Prepare your ship</h2>
          <p className="muted">
            Hocking moves cargo out of and into your ship, so it needs two owner
            actions. You enable them once.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const ship = r.ship
              if (ship) {
                run('Prepare ship', () => prepareShip(client, world, me, ship))
              }
            }}
          >
            Enable cargo actions
          </button>
        </section>
      )}

      <section>
        <h2>Loans on offer</h2>
        {s.offers.length === 0 && (
          <p className="muted">This station has no offers yet.</p>
        )}
        <div className="grid">
          {s.offers.map((offer) => (
            <OfferCard
              key={offer.name}
              offer={offer}
              now={now}
              busy={busy}
              canHock={!!r?.ship && r.shipReady}
              isOwner={isOwner}
              onHock={() => {
                const ship = r?.ship
                if (ship) {
                  run(`Hock (${offer.name})`, () =>
                    buildHock(client, world, me, {
                      hockPackage: offer.hockPackage,
                      station: stationId,
                      offer,
                      ship,
                    }),
                  )
                }
              }}
              onRemove={() => {
                const character = r?.ownerCharacter
                const inventory = s.inventory
                if (character && inventory !== undefined) {
                  run(`Remove ${offer.name}`, () =>
                    disableOffer(
                      client,
                      world,
                      me,
                      { entity: stationId, inventory, character },
                      offer.name,
                    ),
                  )
                }
              }}
            />
          ))}
        </div>
      </section>

      {r && r.tickets.length > 0 && (
        <section>
          <h2>Your pawn tickets</h2>
          <div className="grid">
            {r.tickets.map((t) => {
              const offer = s.offers.find((o) => o.name === t.offer)
              const expired = Number(t.dueMs) <= now
              return (
                <TicketCard
                  key={t.id}
                  id={t.id}
                  title={t.offer}
                  left={timeLeft(t.dueMs, now)}
                  expired={expired}
                  repay={offer ? amount(offer.repay) : undefined}
                  busy={busy}
                  canRedeem={!!offer && !!r.ship && r.shipReady}
                  onRedeem={() => {
                    const ship = r.ship
                    if (offer && ship) {
                      run(`Redeem (${offer.name})`, () =>
                        buildRedeem(
                          client,
                          world,
                          me,
                          {
                            hockPackage: offer.hockPackage,
                            station: stationId,
                            offer,
                            ship,
                          },
                          t.id,
                        ),
                      )
                    }
                  }}
                  onBurn={() => {
                    if (hockPackage) {
                      run('Burn ticket', () => buildBurn(hockPackage, t.id))
                    }
                  }}
                  onSend={(to) =>
                    run('Send ticket', () => buildSendTicket(t.id, to))
                  }
                />
              )
            })}
          </div>
        </section>
      )}

      {isOwner && r?.ownerCharacter && (
        <OwnerPanel
          hockPackage={hockPackage}
          character={r.ownerCharacter}
          inventory={s.inventory}
          me={me}
          busy={busy}
          run={run}
        />
      )}

      <StatusLine status={status} />
    </>
  )
}

function OfferCard(props: {
  offer: LiveOffer
  now: number
  busy: boolean
  canHock: boolean
  isOwner: boolean
  onHock: () => void
  onRemove: () => void
}) {
  const { offer, now } = props
  return (
    <div className="offer">
      <h3>{offer.name}</h3>
      <ul className="muted">
        <li>Hock {amount(offer.collateral)}</li>
        <li>Get {amount(offer.loan)} now</li>
        <li>
          Repay {amount(offer.repay)} within{' '}
          {timeLeft(BigInt(now) + offer.termMs, now)}
        </li>
      </ul>
      {props.canHock && (
        <button type="button" disabled={props.busy} onClick={props.onHock}>
          Hock
        </button>
      )}
      {props.isOwner && (
        <button
          type="button"
          className="secondary"
          disabled={props.busy}
          onClick={props.onRemove}
        >
          Remove offer
        </button>
      )}
    </div>
  )
}

function TicketCard(props: {
  id: string
  title: string
  left: string
  expired: boolean
  repay?: string
  busy: boolean
  canRedeem: boolean
  onRedeem: () => void
  onBurn: () => void
  onSend: (to: string) => void
}) {
  const [to, setTo] = useState('')
  return (
    <div className="ticket">
      <h3>{props.title}</h3>
      <div className="row">
        <span>Time left</span>
        <b className={props.expired ? 'bad' : ''}>{props.left}</b>
      </div>
      {props.repay && (
        <div className="row">
          <span>Repay</span>
          <b>{props.repay}</b>
        </div>
      )}
      <div className="muted mono">{props.id}</div>
      <div className="actions">
        {props.expired ? (
          <button
            type="button"
            className="secondary"
            disabled={props.busy}
            onClick={props.onBurn}
          >
            Burn
          </button>
        ) : (
          props.canRedeem && (
            <button
              type="button"
              disabled={props.busy}
              onClick={props.onRedeem}
            >
              Redeem
            </button>
          )
        )}
      </div>
      {!props.expired && (
        <div className="actions">
          <input
            placeholder="Send to address 0x…"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <button
            type="button"
            className="secondary"
            disabled={props.busy || !to}
            onClick={() => props.onSend(to.trim())}
          >
            Send
          </button>
        </div>
      )}
    </div>
  )
}

function OwnerPanel(props: {
  hockPackage?: string
  character: string
  inventory: bigint
  me: string
  busy: boolean
  run: ReturnType<typeof useRun>['run']
}) {
  const { hockPackage, character, inventory, me, busy, run } = props
  const [form, setForm] = useState(config.defaultOffer)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value })

  const tickets = useQuery({
    queryKey: ['open-tickets', hockPackage],
    enabled: !!hockPackage,
    refetchInterval: 10_000,
    queryFn: () => openTickets(config.graphqlUrl, hockPackage ?? ''),
  })
  const now = Date.now()
  const open = (tickets.data ?? []).filter((t) => t.station === stationId)
  const live = open.filter((t) => Number(t.dueMs) > now)

  async function publish() {
    const bytecode = config.bytecode
    if (!bytecode) return
    let published: { hockPackage: string; publisher: string } | undefined
    await run(
      'Publish the hock package',
      () => buildPublish(bytecode, me),
      async (digest) => {
        published = await publishedHock(client, digest)
        localStorage.setItem(savedPackageKey, published.hockPackage)
      },
    )
    const done = published
    if (done) {
      await run('Set up the ticket display', () =>
        buildCreateDisplay(done.hockPackage, done.publisher, me),
      )
    }
  }

  function createOffer() {
    if (!hockPackage) return
    // "type" or "type:variant"
    const key = (item: string) => {
      const [typeId, variantId = '0'] = item.trim().split(':')
      return { tenant, typeId: BigInt(typeId), variantId: BigInt(variantId) }
    }
    const offer: Offer = {
      name: form.name.trim(),
      collateral: {
        key: key(form.collateralType),
        quantity: BigInt(form.collateral),
      },
      loan: { key: key(form.loanType), quantity: BigInt(form.loan) },
      repay: { key: key(form.loanType), quantity: BigInt(form.repay) },
      termMs: BigInt(Math.round(Number(form.termHours) * 3_600_000)),
    }
    run(`Enable offer ${offer.name}`, () =>
      enableOffer(
        client,
        world,
        me,
        { entity: stationId, inventory, character },
        hockPackage,
        offer,
      ),
    )
  }

  return (
    <section>
      <h2>Owner</h2>
      {!hockPackage ? (
        config.bytecode ? (
          <>
            <p className="muted">
              Publish the hock package once from your wallet. You keep its
              UpgradeCap. Two transactions: publish, then the ticket display.
            </p>
            <button type="button" disabled={busy} onClick={publish}>
              Publish package
            </button>
          </>
        ) : (
          <p className="muted">Run pnpm publish:hock, then restart the dApp.</p>
        )
      ) : (
        <>
          <div className="muted mono">Package {hockPackage}</div>
          <h3>New offer</h3>
          <div className="form">
            <label>
              Name <input value={form.name} onChange={set('name')} />
            </label>
            <label>
              Collateral type[:variant]{' '}
              <input
                value={form.collateralType}
                onChange={set('collateralType')}
              />
            </label>
            <label>
              Collateral amount{' '}
              <input value={form.collateral} onChange={set('collateral')} />
            </label>
            <label>
              Loan type[:variant]{' '}
              <input value={form.loanType} onChange={set('loanType')} />
            </label>
            <label>
              Loan amount <input value={form.loan} onChange={set('loan')} />
            </label>
            <label>
              Repay amount <input value={form.repay} onChange={set('repay')} />
            </label>
            <label>
              Term (hours){' '}
              <input value={form.termHours} onChange={set('termHours')} />
            </label>
          </div>
          <p className="muted">
            Enabling an offer also lets any ship dock here, and lets anyone who
            meets the offer's rules move the cargo it names.
          </p>
          <button
            type="button"
            disabled={busy || !form.name.trim()}
            onClick={createOffer}
          >
            Enable offer
          </button>

          <h3>Open tickets</h3>
          {open.length === 0 && <p className="muted">No open tickets.</p>}
          {open.map((t) => (
            <div className="row" key={t.id}>
              <span className="mono">
                {t.offer} · {t.holder ? `${t.holder.slice(0, 10)}…` : 'unknown'}
              </span>
              <b>{timeLeft(t.dueMs, now)}</b>
            </div>
          ))}
          <p className="muted">
            {live.length} live ticket(s) are owed collateral back. You can
            always withdraw with your owner cap, but redeems fail if the
            collateral isn't there.
          </p>
        </>
      )}
    </section>
  )
}
