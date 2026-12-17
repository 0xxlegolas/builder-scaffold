/**
 * Everything a script needs on localnet: the world config, a client, the
 * players' keys, and the IDs of the station and ships the example uses.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  deriveObjectId,
  loadWorldConfig,
  mvrName,
  type WorldConfig,
} from '@evefrontier/world-sdk'
import type { Signer } from '@mysten/sui/cryptography'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import type { Transaction } from '@mysten/sui/transactions'
import type { ItemNames, Items, OwnedAssembly } from './world.js'

/** This example's folder, examples/hock-station. */
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
/** The examples folder, which holds the shared local network and vendor/. */
export const EXAMPLES = join(ROOT, '..')
const LOCALNET = join(EXAMPLES, 'vendor/localnet')

export const RPC_URL = 'http://127.0.0.1:9000'
export const LOCAL_GRAPHQL_URL = 'http://127.0.0.1:9125/graphql'

/** IDs later steps read. Saved in scripts/.state/localnet.json. */
export interface State {
  localnetStart?: string
  hockPackage?: string
}

export interface Context {
  world: WorldConfig
  client: SuiGrpcClient
  /** Owns the hock station. */
  owner: Signer
  /** Hocks a drive core. */
  borrower: Signer
  /** Receives the borrower's ticket and redeems it. */
  friend: Signer
  station: OwnedAssembly
  borrowerShip: OwnedAssembly
  friendShip: OwnedAssembly
  items: Items
  state: State
  saveState(update: State): void
}

/** Tenant and character IDs seeded by world-contracts (its test-resources.json). */
export const LOCAL_TENANT = 'local'
export const LOCAL_CHARACTERS = {
  PLAYER_A: 900000001n,
  PLAYER_B: 900000002n,
  PLAYER_C: 900000003n,
} as const

/** In-game IDs for the assemblies the game stand-in creates. */
export const LOCAL_ASSEMBLIES = {
  station: 7100001n,
  borrowerShip: 7100002n,
  friendShip: 7100003n,
} as const

export const LOCAL_INVENTORY = 1n

/** The item types the game stand-in registers. Drive cores have no variants, so variant 0. */
export const LOCAL_ITEMS: Items = {
  core: { tenant: LOCAL_TENANT, typeId: 100002n, variantId: 0n },
  fuel: { tenant: LOCAL_TENANT, typeId: 7n, variantId: 1n },
}

/** Names for the dApp and the scripts' output, by type ID. */
export const LOCAL_NAMES: ItemNames = {
  '100002': { name: 'drive core' },
  '7': { name: 'fuel', mass: true },
}

type LocalAccount = 'ADMIN' | 'SPONSOR' | 'PLAYER_A' | 'PLAYER_B' | 'PLAYER_C'

/** A localnet genesis account. These keys are public: never use them elsewhere. */
export function localAccount(name: LocalAccount): Ed25519Keypair {
  const file = JSON.parse(
    readFileSync(join(LOCALNET, 'accounts.json'), 'utf8'),
  ) as { accounts: Record<string, { privateKey: string }> }
  const key = file.accounts[name]?.privateKey
  if (!key) throw new Error(`accounts.json has no ${name}`)
  return Ed25519Keypair.fromSecretKey(key)
}

function localWorld(): WorldConfig {
  const manifest = join(LOCALNET, 'world.json')
  if (!existsSync(manifest)) {
    throw new Error(
      `${manifest} not found. Start the local network first: pnpm localnet:start`,
    )
  }
  return loadWorldConfig(manifest)
}

function localnetStart(): string | undefined {
  const path = join(LOCALNET, 'start.json')
  if (!existsSync(path)) return undefined
  return (JSON.parse(readFileSync(path, 'utf8')) as { startId: string }).startId
}

/** A client that resolves @evefrontier MVR names to the localnet package IDs. */
export function localClient(world: WorldConfig): SuiGrpcClient {
  const packages: Record<string, string> = {}
  for (const [pkg, id] of Object.entries(world.packageOverrides ?? {})) {
    packages[mvrName(world.env, pkg)] = id
  }
  return new SuiGrpcClient({
    network: 'localnet',
    baseUrl: RPC_URL,
    mvr: { overrides: { packages } },
  })
}

export function loadContext(): Context {
  const world = localWorld()
  const id = (inGameId: bigint) =>
    deriveObjectId(world, { id: inGameId, tenant: LOCAL_TENANT })
  const assembly = (inGameId: bigint, character: bigint): OwnedAssembly => ({
    entity: id(inGameId),
    inventory: LOCAL_INVENTORY,
    character: id(character),
  })

  const stateDir = join(ROOT, 'scripts/.state')
  const statePath = join(stateDir, 'localnet.json')
  let state: State = existsSync(statePath)
    ? (JSON.parse(readFileSync(statePath, 'utf8')) as State)
    : {}
  const save = () => {
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`)
  }
  // Each `pnpm localnet:start` begins again from the snapshot, so IDs saved
  // before it no longer exist.
  const start = localnetStart()
  if (start && state.localnetStart !== start) state = { localnetStart: start }

  return {
    world,
    client: localClient(world),
    owner: localAccount('PLAYER_A'),
    borrower: localAccount('PLAYER_B'),
    friend: localAccount('PLAYER_C'),
    station: assembly(LOCAL_ASSEMBLIES.station, LOCAL_CHARACTERS.PLAYER_A),
    borrowerShip: assembly(
      LOCAL_ASSEMBLIES.borrowerShip,
      LOCAL_CHARACTERS.PLAYER_B,
    ),
    friendShip: assembly(
      LOCAL_ASSEMBLIES.friendShip,
      LOCAL_CHARACTERS.PLAYER_C,
    ),
    items: LOCAL_ITEMS,
    state,
    saveState(update) {
      Object.assign(state, update)
      save()
    },
  }
}

export function requireHockPackage(ctx: Context): string {
  if (!ctx.state.hockPackage) {
    throw new Error(
      'The hock package is not published yet. Run: pnpm publish:hock',
    )
  }
  return ctx.state.hockPackage
}

/** A sent transaction's digest and the objects it created, by type. */
export interface Sent {
  digest: string
  created: Record<string, string>
}

/** Sign and send `tx`, wait for it, and throw if it failed. */
export async function execute(
  ctx: Context,
  tx: Transaction,
  signer: Signer,
): Promise<Sent> {
  const result = await ctx.client.signAndExecuteTransaction({
    transaction: tx,
    signer,
    include: { effects: true, objectTypes: true },
  })
  if (result.$kind === 'FailedTransaction') {
    throw new Error(
      `transaction failed: ${result.FailedTransaction.status.error?.message ?? 'unknown'}`,
    )
  }
  const { digest, effects, objectTypes } = result.Transaction
  await ctx.client.waitForTransaction({ digest })
  const created: Record<string, string> = {}
  for (const change of effects.changedObjects) {
    if (change.idOperation === 'Created') {
      created[objectTypes[change.objectId] ?? 'unknown'] = change.objectId
    }
  }
  return { digest, created }
}

/** Send `tx` from `sender` with `sponsor` paying gas, as the game does. */
export async function executeSponsored(
  ctx: Context,
  tx: Transaction,
  sender: Signer,
  sponsor: Signer,
): Promise<string> {
  tx.setSender(sender.toSuiAddress())
  tx.setGasOwner(sponsor.toSuiAddress())
  const bytes = await tx.build({ client: ctx.client })
  const signatures = await Promise.all(
    [sender, sponsor].map(
      async (s) => (await s.signTransaction(bytes)).signature,
    ),
  )
  const result = await ctx.client.executeTransaction({
    transaction: bytes,
    signatures,
    include: { effects: true },
  })
  if (result.$kind === 'FailedTransaction') {
    throw new Error(
      `transaction failed: ${result.FailedTransaction.status.error?.message ?? 'unknown'}`,
    )
  }
  await ctx.client.waitForTransaction({ digest: result.Transaction.digest })
  return result.Transaction.digest
}

/** Simulate `tx` and return the abort message, or `undefined` if it would succeed. */
export async function simulateFailure(
  ctx: Context,
  tx: Transaction,
  sender: string,
): Promise<string | undefined> {
  tx.setSender(sender)
  const res = await ctx.client.simulateTransaction({ transaction: tx })
  if (res.$kind === 'FailedTransaction') {
    return res.FailedTransaction.status.error?.message ?? 'unknown error'
  }
  return undefined
}

export function report(
  title: string,
  rows: Record<string, string | bigint | number>,
): void {
  console.log(`\n${title}`)
  const width = Math.max(...Object.keys(rows).map((k) => k.length))
  for (const [k, v] of Object.entries(rows))
    console.log(`  ${k.padEnd(width)}  ${v}`)
}

export function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(`check failed: ${message}`)
  console.log(`  ok: ${message}`)
}
