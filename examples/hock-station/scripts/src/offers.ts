/** Owner: enable every offer on the station, each as a hock and a redeem action. */
import {
  execute,
  LOCAL_NAMES,
  loadContext,
  report,
  requireHockPackage,
} from './lib/context.js'
import { defaultOffers, describeAmount, enableOffer } from './lib/world.js'

const ctx = loadContext()
const hockPackage = requireHockPackage(ctx)

for (const offer of defaultOffers(ctx.items)) {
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
    hock: `${describeAmount(offer.collateral, LOCAL_NAMES)} for ${describeAmount(offer.loan, LOCAL_NAMES)}`,
    redeem: `${describeAmount(offer.repay, LOCAL_NAMES)} within ${Number(offer.termMs) / 1000} s`,
    transaction: digest,
  })
}
