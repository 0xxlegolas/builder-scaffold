/** Steps the scripts share: ship setup, balance snapshots, and ticket lookups. */
import type { Signer } from '@mysten/sui/cryptography'
import { type Context, execute, report } from './context.js'
import {
  itemBalances,
  kg,
  type OwnedAssembly,
  prepareShip,
  type Ticket,
  ticketsOf,
} from './world.js'

export interface Snapshot {
  stationCores: bigint
  stationFuel: bigint
  shipCores: bigint
  shipFuel: bigint
}

export async function snapshot(
  ctx: Context,
  signer: Signer,
  ship: OwnedAssembly,
): Promise<Snapshot> {
  const keys = [ctx.items.core, ctx.items.fuel]
  const sender = signer.toSuiAddress()
  const [[stationCores, stationFuel], [shipCores, shipFuel]] =
    await Promise.all([
      itemBalances(
        ctx.client,
        ctx.world,
        sender,
        ctx.station.entity,
        ctx.station.inventory,
        keys,
      ),
      itemBalances(
        ctx.client,
        ctx.world,
        sender,
        ship.entity,
        ship.inventory,
        keys,
      ),
    ])
  return { stationCores, stationFuel, shipCores, shipFuel }
}

export function printSnapshot(title: string, s: Snapshot): void {
  report(title, {
    'station drive cores': s.stationCores,
    'station fuel': kg(s.stationFuel),
    'ship drive cores': s.shipCores,
    'ship fuel': kg(s.shipFuel),
  })
}

/** Enable the ship's own cargo actions once, if they are missing. */
export async function ensureShipReady(
  ctx: Context,
  signer: Signer,
  ship: OwnedAssembly,
): Promise<void> {
  const tx = await prepareShip(
    ctx.client,
    ctx.world,
    signer.toSuiAddress(),
    ship,
  )
  if (!tx) return
  await execute(ctx, tx, signer)
  console.log('enabled ship_withdraw and ship_deposit on the ship')
}

/** The newest ticket `signer` holds for `offer` at the station. */
export async function latestTicket(
  ctx: Context,
  hockPackage: string,
  signer: Signer,
  offer: string,
): Promise<Ticket | undefined> {
  const tickets = await ticketsOf(
    ctx.client,
    hockPackage,
    signer.toSuiAddress(),
  )
  return tickets
    .filter((t) => t.offer === offer && t.station === ctx.station.entity)
    .sort((a, b) => Number(b.issuedMs - a.issuedMs))[0]
}
