/** Owner: enable every offer on the station, each as a hock and a redeem action. */
import {
  execute,
  loadContext,
  report,
  requireHockPackage,
} from './lib/context.js'
import { describeAmount, enableOffer, offers } from './lib/world.js'

const ctx = loadContext()
const hockPackage = requireHockPackage(ctx)

for (const offer of offers(ctx.items)) {
  const tx = await enableOffer(
    ctx.client,
    ctx.world,
    ctx.owner.toSuiAddress(),
    ctx.station,
    hockPackage,
    offer,
  )
  const { digest } = await execute(ctx, tx, ctx.owner)
  report(`Enabled offer "${offer.name}"`, {
    hock: `${describeAmount(offer.collateral, ctx.items)} for ${describeAmount(offer.loan, ctx.items)}`,
    redeem: `${describeAmount(offer.repay, ctx.items)} within ${Number(offer.termMs) / 1000} s`,
    transaction: digest,
  })
}
