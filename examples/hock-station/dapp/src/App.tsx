import { ConnectButton } from '@mysten/dapp-kit-react/ui'
import { useState } from 'react'
import { config } from './config'
import { Owner } from './Owner'
import { Player } from './Player'
import { type AppSigner, testSigner, useWalletSigner } from './signer'

export function App() {
  const wallet = useWalletSigner()
  const [choice, setChoice] = useState('1')
  const signer: AppSigner | undefined =
    choice === 'wallet'
      ? wallet
      : testSigner(
          config.testAccounts[Number(choice)].name,
          config.testAccounts[Number(choice)].key,
        )

  return (
    <main>
      <header>
        <h1>Hock Station</h1>
        <div className="signer">
          <select
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            aria-label="Signer"
          >
            <option value="wallet">Wallet</option>
            {config.testAccounts.map((a, i) => (
              <option key={a.name} value={String(i)}>
                Test account: {a.name}
              </option>
            ))}
          </select>
          {choice === 'wallet' && <ConnectButton />}
        </div>
      </header>
      {!config.hockPackage && (
        <section className="bad">
          The hock package is not published yet. Run pnpm publish:hock, then
          restart the dApp.
        </section>
      )}
      {signer && config.hockPackage ? (
        signer.address === config.owner ? (
          <Owner key={signer.address} signer={signer} />
        ) : (
          <Player key={signer.address} signer={signer} />
        )
      ) : (
        <section>Connect a wallet with a ship docked at the station.</section>
      )}
    </main>
  )
}
