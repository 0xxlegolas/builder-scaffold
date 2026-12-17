import {
  deriveObjectId,
  mvrName,
  type WorldConfig,
} from '@evefrontier/world-sdk'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import type { Bytecode, ItemNames } from 'frontier-hock-scripts/world'

/** Built by vite.config.ts, for localnet or for Tetra. */
export interface AppConfig {
  network: 'localnet' | 'testnet'
  rpcUrl: string
  graphqlUrl: string
  world: WorldConfig
  tenant: string
  /** The assembly to show when the URL has no `itemId`. */
  defaultItemId: string
  itemNames: ItemNames
  /** What the owner's "New offer" form starts with. Amounts are in base units. */
  defaultOffer: {
    name: string
    collateralType: string
    loanType: string
    collateral: string
    loan: string
    repay: string
    termHours: string
  }
  /** Testnet: the compiled hock package the owner publishes from the dApp. */
  bytecode?: Bytecode
  /** Localnet: the package `pnpm publish:hock` published. */
  hockPackage?: string
  testAccounts: { name: string; key: string }[]
}

declare const __APP_CONFIG__: AppConfig

export const config = __APP_CONFIG__

/**
 * The game opens an assembly's dApp with its `itemId` and `tenant` in the URL.
 * Outside the game, the default assembly from the config.
 */
const params = new URLSearchParams(window.location.search)
export const tenant = params.get('tenant') ?? config.tenant
export const itemId = params.get('itemId') ?? config.defaultItemId
export const stationId = deriveObjectId(config.world, {
  id: BigInt(itemId),
  tenant,
})

export const client = new SuiGrpcClient({
  network: config.network,
  baseUrl: config.rpcUrl,
  mvr:
    config.network === 'localnet'
      ? {
          overrides: {
            packages: Object.fromEntries(
              Object.entries(config.world.packageOverrides ?? {}).map(
                ([pkg, id]) => [mvrName(config.world.env, pkg), id],
              ),
            ),
          },
        }
      : { url: 'https://testnet.mvr.mystenlabs.com' },
})
