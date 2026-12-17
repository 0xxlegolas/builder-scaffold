/**
 * The wallet connection. Wallets that follow the Sui wallet standard, such as
 * EVE Vault, are detected in the browser and reconnect on load.
 */
import { createDAppKit } from '@mysten/dapp-kit-react'
import { client, config } from './config'

export const dAppKit = createDAppKit({
  networks: [config.network],
  defaultNetwork: config.network,
  createClient: () => client,
  autoConnect: true,
  slushWalletConfig: null,
})

declare module '@mysten/dapp-kit-react' {
  interface Register {
    dAppKit: typeof dAppKit
  }
}
