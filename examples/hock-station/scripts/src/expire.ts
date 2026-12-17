/**
 * Borrower: take a 15-second flash loan and let it run out. The ticket can no
 * longer redeem, the station keeps the drive core, and the borrower burns the
 * dead ticket.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import {
  check,
  execute,
  loadContext,
  requireHockPackage,
  simulateFailure,
} from './lib/context.js'
import { latestTicket, snapshot } from './lib/steps.js'
import {
  buildBurn,
  buildHock,
  buildRedeem,
  defaultOffers,
  ticketsOf,
} from './lib/world.js'

const ctx = loadContext()
const hockPackage = requireHockPackage(ctx)
const offer = defaultOffers(ctx.items).find((o) => o.name === 'flash')
if (!offer) throw new Error('no "flash" offer')
const { borrower, borrowerShip: ship } = ctx
const sender = borrower.toSuiAddress()
const call = { hockPackage, station: ctx.station.entity, offer, ship }

await execute(
  ctx,
  await buildHock(ctx.client, ctx.world, sender, call),
  borrower,
)
const ticket = await latestTicket(ctx, hockPackage, borrower, offer.name)
if (!ticket) throw new Error('no flash ticket')
const hocked = await snapshot(ctx, borrower, ship)
console.log(
  `Hocked a drive core on a flash loan. Waiting ${Number(offer.termMs) / 1000} s for it to expire ...`,
)
await sleep(Number(offer.termMs) + 3_000)

console.log('\nChecks')
const abort = await simulateFailure(
  ctx,
  await buildRedeem(ctx.client, ctx.world, sender, call, ticket.id),
  sender,
)
check(abort?.includes('EExpired') ?? false, 'the expired ticket cannot redeem')
const now = await snapshot(ctx, borrower, ship)
check(
  now.stationCores === hocked.stationCores,
  'the station keeps the drive core',
)

await execute(ctx, buildBurn(hockPackage, ticket.id), borrower)
const left = await ticketsOf(ctx.client, hockPackage, sender)
check(
  !left.some((t) => t.id === ticket.id),
  'the borrower burned the dead ticket',
)
