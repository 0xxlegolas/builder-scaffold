/**
 * Borrower: hock a drive core for 20 kg of fuel and get a pawn ticket. Then
 * hand the ticket to a friend, who redeems it in `pnpm redeem`.
 */
import { MASS_UNIT } from '@evefrontier/world-sdk'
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
import { buildHock, buildSendTicket, defaultOffers, kg } from './lib/world.js'

const ctx = loadContext()
const hockPackage = requireHockPackage(ctx)
const offer = defaultOffers(ctx.items).find((o) => o.name === 'drive')
if (!offer) throw new Error('no "drive" offer')
const { borrower, borrowerShip: ship } = ctx
const call = { hockPackage, station: ctx.station.entity, offer, ship }

await ensureShipReady(ctx, borrower, ship)

const greedy = {
  ...offer,
  loan: { ...offer.loan, quantity: offer.loan.quantity + MASS_UNIT },
}
const abort = await simulateFailure(
  ctx,
  await buildHock(ctx.client, ctx.world, borrower.toSuiAddress(), {
    ...call,
    offer: greedy,
  }),
  borrower.toSuiAddress(),
)
console.log('\nChecks')
check(
  abort?.includes('EQuantityAboveMax') ?? false,
  `asking for ${kg(greedy.loan.quantity)} instead of ${kg(offer.loan.quantity)} is refused`,
)

const before = await snapshot(ctx, borrower, ship)
printSnapshot('Before', before)
const { digest } = await execute(
  ctx,
  await buildHock(ctx.client, ctx.world, borrower.toSuiAddress(), call),
  borrower,
)
console.log(`\nHocked with "hock:${offer.name}": ${digest}`)
const after = await snapshot(ctx, borrower, ship)
printSnapshot('After', after)

const ticket = await latestTicket(ctx, hockPackage, borrower, offer.name)
console.log('\nChecks')
check(
  after.stationCores === before.stationCores + 1n,
  'the station holds the drive core',
)
check(
  after.shipCores === before.shipCores - 1n,
  'the ship gave up one drive core',
)
check(
  after.shipFuel === before.shipFuel + offer.loan.quantity,
  `the ship got ${kg(offer.loan.quantity)} of fuel`,
)
check(
  after.stationFuel === before.stationFuel - offer.loan.quantity,
  'the fuel came from the station',
)
check(ticket !== undefined, 'the borrower holds a pawn ticket')
if (!ticket) process.exit(1)
check(
  ticket.dueMs - ticket.issuedMs === offer.termMs,
  'the ticket is due in 24 hours',
)

await execute(
  ctx,
  buildSendTicket(ticket.id, ctx.friend.toSuiAddress()),
  borrower,
)
check(
  (await latestTicket(ctx, hockPackage, ctx.friend, offer.name))?.id ===
    ticket.id,
  'the borrower sent the ticket to a friend',
)
