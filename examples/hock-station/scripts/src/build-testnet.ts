/**
 * Compile move/hock against the world's test tier (Tetra) and save the
 * bytecode the dApp publishes from the owner's wallet. Run after changing the
 * Move code. Uses the Sui CLI in the localnet container, with a testnet-only
 * client config so it never touches the container's own.
 */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './lib/context.js'

const config =
  'mkdir -p /tmp/tn && echo "[]" > /tmp/tn/sui.keystore && ' +
  'printf "keystore:\\n  File: /tmp/tn/sui.keystore\\nenvs:\\n  - alias: testnet\\n    rpc: \\"https://fullnode.testnet.sui.io:443\\"\\n    ws: ~\\n    basic_auth: ~\\nactive_env: testnet\\nactive_address: ~\\n" > /tmp/tn/client.yaml'
const output = execFileSync(
  'docker',
  [
    'exec',
    '-w',
    '/scaffold/hock-station/move/hock',
    'frontier-localnet',
    'sh',
    '-c',
    `${config} && sui move --client.config /tmp/tn/client.yaml build ` +
      '--dump-bytecode-as-base64 --build-env testnet ' +
      '--pubfile-path /scaffold/hock-station/scripts/Pub.tetra.toml',
  ],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)
const { modules, dependencies } = JSON.parse(
  output.slice(output.indexOf('{')),
) as { modules: string[]; dependencies: string[] }
const out = join(ROOT, 'dapp/src/hock.testnet.json')
writeFileSync(out, `${JSON.stringify({ modules, dependencies }, null, 2)}\n`)
console.log(`Wrote ${out}`)
