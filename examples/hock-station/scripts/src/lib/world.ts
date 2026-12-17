/**
 * Transaction builders and reads shared by the scripts and the dApp. Nothing
 * here touches the file system or private keys, so it runs in a browser too.
 *
 * The world calls come from @evefrontier/world-sdk. The `pawn` calls are this
 * example's own Move code in move/hock.
 */
import {
  balanceOf,
  borrowAccess,
  type CapObjectRef,
  completeRequest,
  deposit,
  depositRequirement,
  disableAction,
  enableAction,
  interact,
  MASS_UNIT,
  mvrName,
  ownerRequirement,
  returnAccess,
  setRule,
  type VariantKeyInput,
  verifyOwner,
  type WorldConfig,
  withdraw,
  withdrawRequirement,
} from '@evefrontier/world-sdk'
import { bcs } from '@mysten/sui/bcs'
import type { ClientWithCoreApi } from '@mysten/sui/client'
import { Transaction, type TransactionArgument } from '@mysten/sui/transactions'

export interface ItemAmount {
  key: VariantKeyInput
  quantity: bigint
}

export interface Items {
  /** What players hock: a salvaged drive core, counted in units. */
  core: VariantKeyInput
  /** What the station lends and is repaid in. Counted by mass, in base units (1e-9 kg). */
  fuel: VariantKeyInput
}

/** A loan the station offers, as a pair of actions: `hock:<name>` and `redeem:<name>`. */
export interface Offer {
  name: string
  collateral: ItemAmount
  loan: ItemAmount
  repay: ItemAmount
  termMs: bigint
}

/** The offers the localnet scripts enable. The dApp reads offers from the chain instead. */
export function defaultOffers(items: Items): Offer[] {
  return [
    {
      name: 'drive',
      collateral: { key: items.core, quantity: 1n },
      loan: { key: items.fuel, quantity: 20n * MASS_UNIT },
      repay: { key: items.fuel, quantity: 22n * MASS_UNIT },
      termMs: 24n * 60n * 60n * 1000n,
    },
    {
      name: 'flash',
      collateral: { key: items.core, quantity: 1n },
      loan: { key: items.fuel, quantity: 5n * MASS_UNIT },
      repay: { key: items.fuel, quantity: 6n * MASS_UNIT },
      termMs: 15_000n,
    },
  ]
}

export const hockAction = (offer: string) => `hock:${offer}`
export const redeemAction = (offer: string) => `redeem:${offer}`

/** A player's ship (or any assembly they own) and the character that holds its cap. */
export interface OwnedAssembly {
  entity: string
  inventory: bigint
  /** The owner's character, which holds the assembly's AccessCap. */
  character: string
}

// ---------------------------------------------------------------------------
// Access caps
// ---------------------------------------------------------------------------

function coreId(world: WorldConfig): string {
  return world.packageOverrides?.core ?? mvrName(world.env, 'core')
}

/** The core package's original ID, for Move type names. */
function coreTypeId(world: WorldConfig): string {
  return (
    world.packageOriginalIds?.core ??
    world.packageOverrides?.core ??
    mvrName(world.env, 'core')
  )
}

async function accessCaps(
  client: ClientWithCoreApi,
  world: WorldConfig,
  owner: string,
): Promise<{ entity: string; ref: CapObjectRef }[]> {
  const caps: { entity: string; ref: CapObjectRef }[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<
      ReturnType<typeof client.core.listOwnedObjects<{ json: true }>>
    > = await client.core.listOwnedObjects({
      owner,
      type: `${coreTypeId(world)}::access_cap::AccessCap`,
      include: { json: true },
      cursor,
    })
    for (const object of page.objects) {
      const entity = (object.json as { entity?: string } | null)?.entity
      if (entity) {
        caps.push({
          entity,
          ref: {
            objectId: object.objectId,
            version: object.version,
            digest: object.digest,
          },
        })
      }
    }
    cursor = page.hasNextPage ? page.cursor : null
  } while (cursor)
  return caps
}

export async function findAccessCap(
  client: ClientWithCoreApi,
  world: WorldConfig,
  owner: string,
  entity: string,
): Promise<CapObjectRef> {
  const cap = (await accessCaps(client, world, owner)).find(
    (c) => c.entity === entity,
  )
  if (!cap) throw new Error(`no AccessCap for ${entity} owned by ${owner}`)
  return cap.ref
}

/**
 * Borrow the assembly's cap from its owner's character, run `body` with it,
 * and put it back, all in `tx`. The signer must own the character.
 */
export async function withAssemblyCap(
  tx: Transaction,
  client: ClientWithCoreApi,
  world: WorldConfig,
  owner: string,
  assembly: OwnedAssembly,
  body: (cap: TransactionArgument) => void,
): Promise<void> {
  const [characterCap, assemblyCap] = await Promise.all([
    findAccessCap(client, world, owner, assembly.character),
    findAccessCap(client, world, assembly.character, assembly.entity),
  ])
  const character = tx.object(assembly.character)
  const [cap, receipt] = borrowAccess(
    tx,
    world,
    character,
    tx.object(characterCap.objectId),
    assemblyCap,
  )
  body(cap)
  returnAccess(tx, world, character, cap, receipt)
}

// ---------------------------------------------------------------------------
// Owner: offers
// ---------------------------------------------------------------------------

const exact = (item: ItemAmount) => ({
  typeId: item.key.typeId,
  variantId: item.key.variantId,
  minQuantity: item.quantity,
  maxQuantity: item.quantity,
})

/**
 * Enable (or replace) an offer's two actions on the station, and open them,
 * and docking, to anyone who meets their requirements. Signed by the owner.
 */
export async function enableOffer(
  client: ClientWithCoreApi,
  world: WorldConfig,
  owner: string,
  station: OwnedAssembly,
  hockPackage: string,
  offer: Offer,
): Promise<Transaction> {
  const names = [hockAction(offer.name), redeemAction(offer.name)]
  const existing = await ownerActionNames(client, world, owner, station.entity)
  const tx = new Transaction()
  await withAssemblyCap(tx, client, world, owner, station, (cap) => {
    const entity = tx.object(station.entity)
    for (const name of names) {
      if (existing.includes(name)) disableAction(tx, world, entity, name, cap)
    }
    enableAction(
      tx,
      world,
      entity,
      names[0],
      [
        tx.moveCall({
          target: `${hockPackage}::pawn::issue_requirement`,
          arguments: [tx.pure.string(offer.name), tx.pure.u64(offer.termMs)],
        }),
        depositRequirement(
          tx,
          world,
          station.inventory,
          exact(offer.collateral),
        ),
        withdrawRequirement(tx, world, station.inventory, exact(offer.loan)),
      ],
      cap,
    )
    enableAction(
      tx,
      world,
      entity,
      names[1],
      [
        tx.moveCall({
          target: `${hockPackage}::pawn::redeem_requirement`,
          arguments: [tx.pure.string(offer.name)],
        }),
        depositRequirement(tx, world, station.inventory, exact(offer.repay)),
        withdrawRequirement(
          tx,
          world,
          station.inventory,
          exact(offer.collateral),
        ),
      ],
      cap,
    )
    // Cargo moves default to the owner. An empty rule opens them to anyone
    // who meets the action's requirements.
    for (const name of names) {
      for (const permission of ['CargoIn', 'CargoOut'] as const) {
        setRule(tx, world, entity, cap, permission, name, [])
      }
    }
    // Let any ship dock. The world SDK doesn't name Dock yet.
    setRule(
      tx,
      world,
      entity,
      cap,
      `${coreTypeId(world)}::docking::Dock`,
      null,
      [],
    )
  })
  return tx
}

/** Remove an offer's actions. Open tickets for it can no longer redeem. */
export async function disableOffer(
  client: ClientWithCoreApi,
  world: WorldConfig,
  owner: string,
  station: OwnedAssembly,
  offer: string,
): Promise<Transaction> {
  const existing = await ownerActionNames(client, world, owner, station.entity)
  const tx = new Transaction()
  await withAssemblyCap(tx, client, world, owner, station, (cap) => {
    for (const name of [hockAction(offer), redeemAction(offer)]) {
      if (existing.includes(name)) {
        disableAction(tx, world, tx.object(station.entity), name, cap)
      }
    }
  })
  return tx
}

// ---------------------------------------------------------------------------
// Player: ship actions, hock, redeem, burn
// ---------------------------------------------------------------------------

export const SHIP_WITHDRAW = 'ship_withdraw'
export const SHIP_DEPOSIT = 'ship_deposit'

/**
 * Enable the ship's own withdraw and deposit actions, skipping any that
 * exist. Returns `undefined` when there is nothing to do.
 */
export async function prepareShip(
  client: ClientWithCoreApi,
  world: WorldConfig,
  owner: string,
  ship: OwnedAssembly,
): Promise<Transaction | undefined> {
  const existing = await ownerActionNames(client, world, owner, ship.entity)
  const missing = [SHIP_WITHDRAW, SHIP_DEPOSIT].filter(
    (n) => !existing.includes(n),
  )
  if (!missing.length) return undefined
  const tx = new Transaction()
  await withAssemblyCap(tx, client, world, owner, ship, (cap) => {
    const entity = tx.object(ship.entity)
    for (const name of missing) {
      const move =
        name === SHIP_WITHDRAW
          ? withdrawRequirement(tx, world, ship.inventory, {})
          : depositRequirement(tx, world, ship.inventory, {})
      enableAction(
        tx,
        world,
        entity,
        name,
        [ownerRequirement(tx, world), move],
        cap,
      )
    }
  })
  return tx
}

export interface StationCall {
  hockPackage: string
  station: string
  offer: Offer
  /** The player's ship, docked at the station. */
  ship: OwnedAssembly
}

/**
 * One transaction across three requests: take `give` out of the ship, run the
 * station action (`handler` first, then deposit `give`, then withdraw `take`),
 * and put `take` into the ship.
 */
async function stationSwap(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  call: StationCall,
  action: string,
  give: ItemAmount,
  take: ItemAmount,
  handler: (tx: Transaction, request: TransactionArgument) => void,
): Promise<Transaction> {
  const tx = new Transaction()
  tx.setSender(sender)
  await withAssemblyCap(tx, client, world, sender, call.ship, (shipCap) => {
    const ship = tx.object(call.ship.entity)
    const station = tx.object(call.station)

    const out = interact(tx, world, ship, SHIP_WITHDRAW)
    verifyOwner(tx, world, ship, out, shipCap)
    const given = withdraw(tx, world, ship, out, shipCap, give)
    completeRequest(tx, world, ship, out)

    const request = interact(tx, world, station, action)
    handler(tx, request)
    const anyone = { accessBy: 'policy' } as const
    deposit(tx, world, station, request, anyone, given)
    const taken = withdraw(tx, world, station, request, anyone, take)
    completeRequest(tx, world, station, request)

    const back = interact(tx, world, ship, SHIP_DEPOSIT)
    verifyOwner(tx, world, ship, back, shipCap)
    deposit(tx, world, ship, back, shipCap, taken)
    completeRequest(tx, world, ship, back)
  })
  return tx
}

/** Hock the offer's collateral for its loan. The sender gets the ticket. */
export function buildHock(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  call: StationCall,
): Promise<Transaction> {
  const { offer } = call
  return stationSwap(
    client,
    world,
    sender,
    call,
    hockAction(offer.name),
    offer.collateral,
    offer.loan,
    (tx, request) => {
      const ticket = tx.moveCall({
        target: `${call.hockPackage}::pawn::issue`,
        arguments: [request, tx.object.clock()],
      })
      tx.transferObjects([ticket], sender)
    },
  )
}

/** Repay the loan and take the collateral back, burning `ticket`. */
export function buildRedeem(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  call: StationCall,
  ticket: string,
): Promise<Transaction> {
  const { offer } = call
  return stationSwap(
    client,
    world,
    sender,
    call,
    redeemAction(offer.name),
    offer.repay,
    offer.collateral,
    (tx, request) => {
      tx.moveCall({
        target: `${call.hockPackage}::pawn::redeem`,
        arguments: [request, tx.object(ticket), tx.object.clock()],
      })
    },
  )
}

/** Destroy an expired ticket. */
export function buildBurn(hockPackage: string, ticket: string): Transaction {
  const tx = new Transaction()
  tx.moveCall({
    target: `${hockPackage}::pawn::burn`,
    arguments: [tx.object(ticket), tx.object.clock()],
  })
  return tx
}

export function buildSendTicket(ticket: string, to: string): Transaction {
  const tx = new Transaction()
  tx.transferObjects([tx.object(ticket)], to)
  return tx
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface Ticket {
  id: string
  station: string
  offer: string
  issuedMs: bigint
  dueMs: bigint
  /** The address holding it, when known. */
  holder?: string
}

export const ticketType = (hockPackage: string) =>
  `${hockPackage}::pawn::PawnTicket`

interface TicketJson {
  station_id: string
  offer: string
  issued_ms: string
  due_ms: string
}

function toTicket(id: string, json: TicketJson, holder?: string): Ticket {
  return {
    id,
    station: json.station_id,
    offer: json.offer,
    issuedMs: BigInt(json.issued_ms),
    dueMs: BigInt(json.due_ms),
    holder,
  }
}

/** The pawn tickets `owner` holds. */
export async function ticketsOf(
  client: ClientWithCoreApi,
  hockPackage: string,
  owner: string,
): Promise<Ticket[]> {
  const tickets: Ticket[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<
      ReturnType<typeof client.core.listOwnedObjects<{ json: true }>>
    > = await client.core.listOwnedObjects({
      owner,
      type: ticketType(hockPackage),
      include: { json: true },
      cursor,
    })
    for (const o of page.objects) {
      tickets.push(toTicket(o.objectId, o.json as unknown as TicketJson, owner))
    }
    cursor = page.hasNextPage ? page.cursor : null
  } while (cursor)
  return tickets
}

/**
 * Every live ticket, from the GraphQL indexer. Redeemed and burned tickets are
 * deleted, so these are the open loans.
 */
export async function openTickets(
  graphqlUrl: string,
  hockPackage: string,
): Promise<Ticket[]> {
  const query = `query($type: String!, $after: String) {
    objects(filter: { type: $type }, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        address
        owner { ... on AddressOwner { address { address } } }
        asMoveObject { contents { json } }
      }
    }
  }`
  const tickets: Ticket[] = []
  let after: string | null = null
  do {
    const res = await fetch(graphqlUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query,
        variables: { type: ticketType(hockPackage), after },
      }),
    })
    const body = (await res.json()) as {
      errors?: { message: string }[]
      data?: {
        objects: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null }
          nodes: {
            address: string
            owner?: { address?: { address: string } }
            asMoveObject: { contents: { json: TicketJson } }
          }[]
        }
      }
    }
    if (!body.data)
      throw new Error(body.errors?.[0]?.message ?? 'GraphQL error')
    for (const n of body.data.objects.nodes) {
      tickets.push(
        toTicket(
          n.address,
          n.asMoveObject.contents.json,
          n.owner?.address?.address,
        ),
      )
    }
    const { hasNextPage, endCursor } = body.data.objects.pageInfo
    after = hasNextPage ? endCursor : null
  } while (after)
  return tickets
}

/** Run read-only Move calls without sending a transaction. */
async function simulateReads(
  client: ClientWithCoreApi,
  sender: string,
  build: (tx: Transaction) => void,
): Promise<Uint8Array[]> {
  const tx = new Transaction()
  tx.setSender(sender)
  build(tx)
  const res = await client.core.simulateTransaction({
    transaction: tx,
    include: { commandResults: true },
  })
  if (res.$kind === 'FailedTransaction') {
    throw new Error(
      `read failed: ${res.FailedTransaction.status.error?.message ?? 'unknown'}`,
    )
  }
  return res.commandResults.map(
    (r) => r.returnValues[0]?.bcs ?? new Uint8Array(),
  )
}

/** Balance of each item in an assembly's inventory. */
export async function itemBalances(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  entity: string,
  inventory: bigint,
  keys: VariantKeyInput[],
): Promise<bigint[]> {
  const values = await simulateReads(client, sender, (tx) => {
    for (const key of keys) {
      balanceOf(tx, world, tx.object(entity), { componentId: inventory, key })
    }
  })
  // Each read is two commands: build the variant key, then `balance_of`.
  return values
    .filter((_, i) => i % 2 === 1)
    .map((v) => BigInt(bcs.u64().parse(v)))
}

export async function ownerActionNames(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  entity: string,
): Promise<string[]> {
  const [value] = await simulateReads(client, sender, (tx) => {
    tx.moveCall({
      target: `${coreId(world)}::entity::owner_action_names`,
      arguments: [tx.object(entity)],
    })
  })
  return bcs.vector(bcs.string()).parse(value)
}

async function dockedEntities(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  entity: string,
): Promise<string[]> {
  const [value] = await simulateReads(client, sender, (tx) => {
    tx.moveCall({
      target: `${coreId(world)}::entity::docked_entities`,
      arguments: [tx.object(entity)],
    })
  })
  return bcs
    .struct('VecSet', { contents: bcs.vector(bcs.Address) })
    .parse(value).contents
}

/** Characters the wallet holds a cap for, and the assemblies each of them holds a cap for. */
async function ownedAssemblies(
  client: ClientWithCoreApi,
  world: WorldConfig,
  wallet: string,
): Promise<{ character: string; entity: string }[]> {
  const result: { character: string; entity: string }[] = []
  for (const { entity: character } of await accessCaps(client, world, wallet)) {
    for (const { entity } of await accessCaps(client, world, character)) {
      result.push({ character, entity })
    }
  }
  return result
}

/** The character through which `wallet` owns `entity`, or `undefined`. */
export async function ownerCharacter(
  client: ClientWithCoreApi,
  world: WorldConfig,
  wallet: string,
  entity: string,
): Promise<string | undefined> {
  const owned = await ownedAssemblies(client, world, wallet)
  return owned.find((o) => o.entity === entity)?.character
}

/**
 * A ship the wallet `owner` controls that is docked at `station`: the wallet
 * holds its character's cap, and the character holds the ship's cap.
 */
export async function findDockedShip(
  client: ClientWithCoreApi,
  world: WorldConfig,
  graphqlUrl: string,
  owner: string,
  station: string,
): Promise<OwnedAssembly | undefined> {
  const docked = new Set(await dockedEntities(client, world, owner, station))
  for (const { character, entity } of await ownedAssemblies(
    client,
    world,
    owner,
  )) {
    if (!docked.has(entity)) continue
    const inventory = await inventoryOf(graphqlUrl, entity)
    if (inventory !== undefined) return { entity, inventory, character }
  }
  return undefined
}

/** The component ID of the first inventory installed on `entity`, from the GraphQL indexer. */
export async function inventoryOf(
  graphqlUrl: string,
  entity: string,
): Promise<bigint | undefined> {
  const query = `query($id: SuiAddress!, $after: String) {
    object(address: $id) {
      dynamicFields(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { name { json } value { ... on MoveValue { type { repr } } } }
      }
    }
  }`
  let after: string | null = null
  do {
    const body = (await (
      await fetch(graphqlUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables: { id: entity, after } }),
      })
    ).json()) as {
      data?: {
        object: {
          dynamicFields: {
            pageInfo: { hasNextPage: boolean; endCursor: string | null }
            nodes: {
              name: { json: { pos0?: string } }
              value: { type?: { repr: string } }
            }[]
          }
        } | null
      }
    }
    const fields = body.data?.object?.dynamicFields
    if (!fields) return undefined
    for (const n of fields.nodes) {
      if (
        n.value.type?.repr.includes('::inventory::Inventory>') &&
        n.name.json.pos0
      ) {
        return BigInt(n.name.json.pos0)
      }
    }
    after = fields.pageInfo.hasNextPage ? fields.pageInfo.endCursor : null
  } while (after)
  return undefined
}

// ---------------------------------------------------------------------------
// Offers, read back from the station's actions
// ---------------------------------------------------------------------------

const RequirementBcs = bcs.struct('Requirement', {
  type_name: bcs.string(),
  component_id: bcs.option(bcs.u64()),
  data: bcs.vector(bcs.u8()),
})
const ActionBcs = bcs.struct('Action', {
  requirements: bcs.vector(RequirementBcs),
  version: bcs.u64(),
})
const ItemRuleBcs = bcs.struct('ItemRequirement', {
  type_id: bcs.option(bcs.u64()),
  variant_id: bcs.option(bcs.u64()),
  min_quantity: bcs.option(bcs.u64()),
  max_quantity: bcs.option(bcs.u64()),
})

export interface LiveOffer extends Offer {
  /** The hock package the offer's actions call, read from its requirement type. */
  hockPackage: string
}

/**
 * Every offer on `station`: each `hock:<name>` action with its matching
 * `redeem:<name>`, decoded from the requirements the owner set.
 */
export async function readOffers(
  client: ClientWithCoreApi,
  world: WorldConfig,
  sender: string,
  station: string,
  tenant: string,
): Promise<LiveOffer[]> {
  const names = (await ownerActionNames(client, world, sender, station))
    .filter((n) => n.startsWith('hock:'))
    .map((n) => n.slice(5))
    .filter((n) => n.length > 0)
  if (!names.length) return []
  const actions = await simulateReads(client, sender, (tx) => {
    for (const name of names) {
      for (const action of [hockAction(name), redeemAction(name)]) {
        tx.moveCall({
          target: `${coreId(world)}::entity::owner_action`,
          arguments: [tx.object(station), tx.pure.string(action)],
        })
      }
    }
  }).catch(() => undefined)
  if (!actions) return []
  const offers: LiveOffer[] = []
  names.forEach((name, i) => {
    try {
      const hock = ActionBcs.parse(actions[2 * i]).requirements
      const redeem = ActionBcs.parse(actions[2 * i + 1]).requirements
      const find = (reqs: typeof hock, suffix: string) =>
        reqs.find((r) => r.type_name.endsWith(suffix))
      const issue = find(hock, '::pawn::Issue')
      const amount = (r: (typeof hock)[number] | undefined): ItemAmount => {
        if (!r) throw new Error('missing rule')
        const rule = ItemRuleBcs.parse(new Uint8Array(r.data))
        return {
          key: {
            tenant,
            typeId: BigInt(rule.type_id ?? 0),
            variantId: BigInt(rule.variant_id ?? 0),
          },
          quantity: BigInt(rule.max_quantity ?? 0),
        }
      }
      if (!issue || !find(redeem, '::pawn::Redeem')) return
      const data = bcs
        .struct('Issue', { offer: bcs.string(), term_ms: bcs.u64() })
        .parse(new Uint8Array(issue.data))
      offers.push({
        name,
        hockPackage: `0x${issue.type_name.split('::')[0]}`,
        collateral: amount(find(hock, '::inventory::Deposit')),
        loan: amount(find(hock, '::inventory::Withdrawal')),
        repay: amount(find(redeem, '::inventory::Deposit')),
        termMs: BigInt(data.term_ms),
      })
    } catch {
      // Not a hock offer this dApp understands.
    }
  })
  return offers
}

// ---------------------------------------------------------------------------
// Owner: publishing the hock package from a wallet
// ---------------------------------------------------------------------------

export interface Bytecode {
  modules: string[]
  dependencies: string[]
}

/** Publish the hock package. The sender keeps its UpgradeCap and Publisher. */
export function buildPublish(bytecode: Bytecode, sender: string): Transaction {
  const tx = new Transaction()
  const [upgradeCap] = tx.publish(bytecode)
  tx.transferObjects([upgradeCap], sender)
  return tx
}

/** Register how pawn tickets look in wallets, with the package's Publisher. */
export function buildCreateDisplay(
  hockPackage: string,
  publisher: string,
  sender: string,
): Transaction {
  const tx = new Transaction()
  const cap = tx.moveCall({
    target: `${hockPackage}::pawn::create_display`,
    arguments: [tx.object('0xd'), tx.object(publisher)],
  })
  tx.transferObjects([cap], sender)
  return tx
}

/** The hock package and its Publisher, from the publish transaction's created objects. */
export async function publishedHock(
  client: ClientWithCoreApi,
  digest: string,
): Promise<{ hockPackage: string; publisher: string }> {
  const result = await client.core.waitForTransaction({
    digest,
    include: { effects: true, objectTypes: true },
  })
  if (result.$kind === 'FailedTransaction') throw new Error('publish failed')
  const { effects, objectTypes } = result.Transaction
  let hockPackage = ''
  let publisher = ''
  for (const change of effects.changedObjects) {
    if (change.idOperation !== 'Created') continue
    const type = objectTypes[change.objectId] ?? ''
    if (type === 'package') hockPackage = change.objectId
    if (type.endsWith('::package::Publisher')) publisher = change.objectId
  }
  if (!hockPackage || !publisher)
    throw new Error('no package in the publish result')
  return { hockPackage, publisher }
}

/** A mass in base units (1e-9 kg) as kilograms, for example "2 kg". */
export function kg(amount: bigint): string {
  const whole = amount / MASS_UNIT
  const fraction = (amount % MASS_UNIT).toString().padStart(9, '0')
  const trimmed = fraction.replace(/0+$/, '')
  return `${whole}${trimmed ? `.${trimmed}` : ''} kg`
}

/** How the dApp names item types: typeId → name, and whether it is counted by mass. */
export type ItemNames = Record<string, { name: string; mass?: boolean }>

export function describeAmount(item: ItemAmount, names: ItemNames): string {
  const known = names[item.key.typeId.toString()]
  if (known?.mass) return `${kg(item.quantity)} ${known.name}`
  return `${item.quantity} × ${known?.name ?? `type ${item.key.typeId}`}`
}
