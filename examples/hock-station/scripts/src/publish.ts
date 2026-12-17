/**
 * Publish the hock Move package (move/hock) as the station owner, set up how
 * pawn tickets look in wallets, and save the package ID.
 *
 * The Sui CLI inside the localnet container publishes it, so its version
 * matches the node and your own Sui CLI's settings are not used.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Transaction } from '@mysten/sui/transactions'
import { EXAMPLES, execute, loadContext, ROOT, report } from './lib/context.js'

const ctx = loadContext()

interface PublishOutput {
  objectChanges?: {
    type: string
    packageId?: string
    objectId?: string
    objectType?: string
  }[]
}

// test-publish finds the world packages in the pubfile `pnpm localnet:start`
// writes. Start from a fresh copy, so publishing again gives a new package.
const stateDir = join(ROOT, 'scripts/.state')
mkdirSync(stateDir, { recursive: true })
copyFileSync(
  join(EXAMPLES, 'vendor/world-contracts/Pub.localnet.toml'),
  join(stateDir, 'Pub.localnet.toml'),
)
const owner = ctx.owner.toSuiAddress()
const uid = process.getuid?.()
const gid = process.getgid?.()
const chown =
  uid === undefined || gid === undefined ? 'true' : `chown -R ${uid}:${gid}`
const output = execFileSync(
  'docker',
  [
    'exec',
    '-w',
    '/scaffold/hock-station/move/hock',
    'frontier-localnet',
    'sh',
    '-c',
    `sui client switch --address ${owner} >/dev/null && ` +
      'sui client test-publish --build-env testnet ' +
      '--pubfile-path /scaffold/hock-station/scripts/.state/Pub.localnet.toml --json; ' +
      'status=$?; sui client switch --address ADMIN >/dev/null; ' +
      `${chown} /scaffold/hock-station/move/hock /scaffold/hock-station/scripts/.state; exit $status`,
  ],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)
const changes = (JSON.parse(output.slice(output.indexOf('{'))) as PublishOutput)
  .objectChanges
const packageId = changes?.find((c) => c.type === 'published')?.packageId
const publisher = changes?.find((c) =>
  c.objectType?.endsWith('::package::Publisher'),
)?.objectId
if (!packageId || !publisher) {
  throw new Error(`no package or Publisher in:\n${output}`)
}
ctx.saveState({ hockPackage: packageId })

// Display V2 lives in the shared DisplayRegistry at 0xd.
const tx = new Transaction()
const cap = tx.moveCall({
  target: `${packageId}::pawn::create_display`,
  arguments: [tx.object('0xd'), tx.object(publisher)],
})
tx.transferObjects([cap], owner)
await execute(ctx, tx, ctx.owner)

report('Published the hock package', { 'package ID': packageId })
