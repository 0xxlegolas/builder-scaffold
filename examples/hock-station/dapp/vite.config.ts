import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { AppConfig } from './src/config'

/**
 * `vite` runs against the local network, with the same configuration as the
 * scripts. `vite --mode tetra` (and `vite build --mode tetra`) runs against
 * Tetra, from tetra.json. Restart after `pnpm publish:hock`.
 */
async function appConfig(mode: string): Promise<AppConfig> {
  if (mode === 'tetra') {
    const raw = JSON.parse(readFileSync('tetra.json', 'utf8'))
    return {
      network: 'testnet',
      rpcUrl: raw.rpcUrl,
      graphqlUrl: raw.graphqlUrl,
      world: {
        env: raw.env,
        chainId: raw.chainId,
        sharedObjects: raw.sharedObjects,
        packageOriginalIds: raw.packageOriginalIds,
      },
      tenant: raw.tenant,
      defaultItemId: raw.defaultItemId,
      itemNames: raw.itemNames,
      defaultOffer: raw.defaultOffer,
      bytecode: JSON.parse(readFileSync('src/hock.testnet.json', 'utf8')),
      testAccounts: [],
    }
  }
  const {
    LOCAL_ASSEMBLIES,
    LOCAL_GRAPHQL_URL,
    LOCAL_NAMES,
    LOCAL_TENANT,
    loadContext,
    localAccount,
    RPC_URL,
  } = await import('frontier-hock-scripts/context')
  const ctx = loadContext()
  return {
    network: 'localnet',
    rpcUrl: RPC_URL,
    graphqlUrl: LOCAL_GRAPHQL_URL,
    world: ctx.world,
    tenant: LOCAL_TENANT,
    defaultItemId: LOCAL_ASSEMBLIES.station.toString(),
    itemNames: LOCAL_NAMES,
    defaultOffer: {
      name: 'drive',
      collateralType: ctx.items.core.typeId.toString(),
      loanType: `${ctx.items.fuel.typeId}:${ctx.items.fuel.variantId}`,
      collateral: '1',
      loan: '20000000000',
      repay: '22000000000',
      termHours: '24',
    },
    hockPackage: ctx.state.hockPackage,
    // Localnet's public test keys, so the dApp can be tried without a wallet.
    testAccounts: (
      [
        ['PLAYER_A (station owner)', 'PLAYER_A'],
        ['PLAYER_B (borrower)', 'PLAYER_B'],
        ['PLAYER_C (friend)', 'PLAYER_C'],
      ] as const
    ).map(([name, account]) => ({
      name,
      key: localAccount(account).getSecretKey(),
    })),
  }
}

export default defineConfig(async ({ mode }) => ({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  define: {
    __APP_CONFIG__: JSON.stringify(await appConfig(mode)),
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
}))
