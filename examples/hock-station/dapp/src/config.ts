import { mvrName, type WorldConfig } from '@evefrontier/world-sdk'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import type { Items, OwnedAssembly } from 'frontier-hock-scripts/world'

/** Built by vite.config.ts from the same files the scripts read. */
export interface AppConfig {
  rpcUrl: string
  graphqlUrl: string
  world: WorldConfig
  station: OwnedAssembly
  shipInventory: bigint
  items: Items
  owner: string
  hockPackage: string
  testAccounts: { name: string; key: string }[]
}

declare const __APP_CONFIG__: unknown

/** vite.config.ts writes bigints as "123n" strings; turn them back. */
function revive(value: unknown): unknown {
  if (typeof value === 'string' && /^\d+n$/.test(value)) {
    return BigInt(value.slice(0, -1))
  }
  if (Array.isArray(value)) return value.map(revive)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, revive(v)]),
    )
  }
  return value
}

export const config = revive(__APP_CONFIG__) as AppConfig

export const client = new SuiGrpcClient({
  network: 'localnet',
  baseUrl: config.rpcUrl,
  mvr: {
    overrides: {
      packages: Object.fromEntries(
        Object.entries(config.world.packageOverrides ?? {}).map(([pkg, id]) => [
          mvrName(config.world.env, pkg),
          id,
        ]),
      ),
    },
  },
})
