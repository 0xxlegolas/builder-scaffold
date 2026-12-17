/**
 * Friend: redeem the ticket the borrower sent. They repay 22 kg of fuel from
 * their own ship and get the drive core.
 */
import {
  check,
  execute,
  loadContext,
  requireHockPackage,
  simulateFailure,
} from './lib/context.js'
import {
  ensureShipReady,
  latestTicket,
  printSnapshot,
  snapshot,
} from './lib/steps.js'
import { buildRedeem, defaultOffers, kg, ticketsOf } from './lib/world.js'

const ctx = loadContext()
const hockPackage = requireHockPackage(ctx)
const all = defaultOffers(ctx.items)
const offer = all.find((o) => o.name === 'drive')
const flash = all.find((o) => o.name === 'flash')
if (!offer || !flash) throw new Error('missing offers')
const { friend, friendShip: ship } = ctx
const call = { hockPackage, station: ctx.station.entity, offer, ship }

const ticket = await latestTicket(ctx, hockPackage, friend, offer.name)
if (!ticket)
  throw new Error('The friend holds no "drive" ticket. Run: pnpm hock')
await ensureShipReady(ctx, friend, ship)

console.log('\nChecks')
const wrongOffer = await simulateFailure(
  ctx,
  await buildRedeem(
    ctx.client,
    ctx.world,
    friend.toSuiAddress(),
    { ...call, offer: flash },
    ticket.id,
  ),
  friend.toSuiAddress(),
)
check(
  wrongOffer?.includes('EWrongOffer') ?? false,
  'a "drive" ticket cannot redeem the "flash" offer',
)

const before = await snapshot(ctx, friend, ship)
printSnapshot('Before', before)
const { digest } = await execute(
  ctx,
  await buildRedeem(
    ctx.client,
    ctx.world,
    friend.toSuiAddress(),
    call,
    ticket.id,
  ),
  friend,
)
console.log(`\nRedeemed with "redeem:${offer.name}": ${digest}`)
const after = await snapshot(ctx, friend, ship)
printSnapshot('After', after)

console.log('\nChecks')
check(
  after.shipCores === before.shipCores + 1n,
  'the friend got the drive core',
)
check(after.stationCores === before.stationCores - 1n, 'the station gave it up')
check(
  after.shipFuel === before.shipFuel - offer.repay.quantity,
  `the friend repaid ${kg(offer.repay.quantity)} of fuel`,
)
check(
  after.stationFuel === before.stationFuel + offer.repay.quantity,
  'the station got the repayment',
)
const left = await ticketsOf(ctx.client, hockPackage, friend.toSuiAddress())
check(!left.some((t) => t.id === ticket.id), 'the ticket was burned')
