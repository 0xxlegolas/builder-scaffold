import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import {
  GRAPHQL_URL,
  loadContext,
  localAccount,
  RPC_URL,
} from 'frontier-hock-scripts/context'
import { defineConfig } from 'vite'
import type { AppConfig } from './src/config'

/**
 * The dApp reads the same configuration as the scripts. It is read when the
 * dev server starts, so restart it after `pnpm publish:hock`.
 */
function appConfig(): AppConfig {
  const ctx = loadContext()
  return {
    rpcUrl: RPC_URL,
    graphqlUrl: GRAPHQL_URL,
    world: ctx.world,
    station: ctx.station,
    shipInventory: ctx.borrowerShip.inventory,
    items: ctx.items,
    owner: ctx.owner.toSuiAddress(),
    hockPackage: ctx.state.hockPackage ?? '',
    // Localnet's public test keys, so the dApp can be tried without a wallet.
    testAccounts: [
      ['PLAYER_A (station owner)', 'PLAYER_A'],
      ['PLAYER_B (borrower)', 'PLAYER_B'],
      ['PLAYER_C (friend)', 'PLAYER_C'],
    ].map(([name, account]) => ({
      name,
      key: localAccount(account as 'PLAYER_A').getSecretKey(),
    })),
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_CONFIG__: JSON.stringify(appConfig(), (_k, v) =>
      typeof v === 'bigint' ? `${v}n` : v,
    ),
  },
  resolve: {
    dedupe: ['@mysten/sui'],
    // The world SDK's file-reading helpers import Node modules; see src/node-stubs.ts.
    alias: Object.fromEntries(
      ['node:fs', 'node:path', 'node:url'].map((m) => [
        m,
        fileURLToPath(new URL('./src/node-stubs.ts', import.meta.url)),
      ]),
    ),
  },
})
