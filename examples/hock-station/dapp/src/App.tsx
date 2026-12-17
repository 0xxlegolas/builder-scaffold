import { ConnectButton } from '@mysten/dapp-kit-react/ui'
import { useState } from 'react'
import { config } from './config'
import { Station } from './Station'
import { type AppSigner, testSigner, useWalletSigner } from './signer'

export function App() {
  const wallet = useWalletSigner()
  const [choice, setChoice] = useState('wallet')
  const test = config.testAccounts[Number(choice)]
  const signer: AppSigner | undefined =
    choice === 'wallet' ? wallet : testSigner(test.name, test.key)

  return (
    <main>
      <header>
        <h1>Hock Station</h1>
        <div className="signer">
          {config.testAccounts.length > 0 && (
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
          )}
          {choice === 'wallet' && <ConnectButton />}
        </div>
      </header>
      <Station key={signer?.address ?? 'guest'} signer={signer} />
    </main>
  )
}
