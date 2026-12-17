/**
 * Game stand-in for localnet. On a real server the game does all of this when
 * players build, fuel, load and dock; builders never call these functions,
 * because each one needs a game admin or sponsor key.
 *
 * Creates:
 *  - a hock station owned by PLAYER_A, stocking 100 kg of fuel
 *  - a ship owned by PLAYER_B (the borrower) carrying 3 drive cores
 *  - a ship owned by PLAYER_C (the friend) carrying 30 kg of fuel
 * Every assembly is powered and online, and both ships are docked at the
 * station. It can run on a localnet where the trading post's setup already ran.
 */
import {
  bridgeInRequirement,
  completeRequest,
  componentIdFromName,
  createStorageUnit,
  depositFuel,
  depositFuelRequirement,
  deriveObjectId,
  deriveVariantId,
  dock,
  enableAdminAction,
  gameItemToChain,
  installFuelBay,
  installGenerator,
  installLayout,
  interact,
  MASS_UNIT,
  mintAccess,
  operateGridRequirement,
  ownerRequirement,
  POWER_SCALE,
  registerVariant,
  setDesiredState,
  setFuelBay,
  setGenerator,
  setPowerGrid,
  VALUE_SCALE,
  type VariantKeyInput,
  verifyOwner,
} from '@evefrontier/world-sdk'
import type { Signer } from '@mysten/sui/cryptography'
import { Transaction } from '@mysten/sui/transactions'
import {
  type Context,
  execute,
  executeSponsored,
  LOCAL_ASSEMBLIES,
  LOCAL_CHARACTERS,
  LOCAL_INVENTORY,
  LOCAL_TENANT,
  loadContext,
  localAccount,
  report,
} from '../lib/context.js'
import {
  findAccessCap,
  type OwnedAssembly,
  withAssemblyCap,
} from '../lib/world.js'

const ctx = loadContext()
const admin = localAccount('ADMIN')
const sponsor = localAccount('SPONSOR')
const { world, items } = ctx

const GENERATOR = componentIdFromName('generator')
const FUEL_BAY = componentIdFromName('fuel')
const GRID = componentIdFromName('power_grid')
const BRIDGE_IN = `bridge_in_${LOCAL_INVENTORY}`

const players = [
  {
    name: 'Hock station (PLAYER_A)',
    signer: ctx.owner,
    assembly: ctx.station,
    inGameId: LOCAL_ASSEMBLIES.station,
    characterId: LOCAL_CHARACTERS.PLAYER_A,
  },
  {
    name: 'Borrower ship (PLAYER_B)',
    signer: ctx.borrower,
    assembly: ctx.borrowerShip,
    inGameId: LOCAL_ASSEMBLIES.borrowerShip,
    characterId: LOCAL_CHARACTERS.PLAYER_B,
  },
  {
    name: 'Friend ship (PLAYER_C)',
    signer: ctx.friend,
    assembly: ctx.friendShip,
    inGameId: LOCAL_ASSEMBLIES.friendShip,
    characterId: LOCAL_CHARACTERS.PLAYER_C,
  },
]

async function exists(ctx: Context, objectId: string): Promise<boolean> {
  try {
    await ctx.client.getObject({ objectId })
    return true
  } catch {
    return false
  }
}

if (await exists(ctx, ctx.friendShip.entity)) {
  console.log('The game setup has already run on this localnet. Nothing to do.')
  process.exit(0)
}

// 1. Register the item variants, unless another example already did.
{
  const tx = new Transaction()
  let any = false
  if (!(await exists(ctx, deriveVariantId(world, items.core)))) {
    registerVariant(tx, world, {
      key: items.core,
      kind: 'units',
      unitVolume: VALUE_SCALE / 10n,
      values: [],
    })
    any = true
  }
  if (!(await exists(ctx, deriveVariantId(world, items.fuel)))) {
    registerVariant(tx, world, {
      key: items.fuel,
      kind: 'mass',
      unitVolume: VALUE_SCALE / 1_000n,
      values: [
        { propertyId: 208, magnitude: 90n * VALUE_SCALE }, // impulse
        { propertyId: 209, magnitude: 0n }, // thermal inefficiency
        { propertyId: 210, magnitude: 14n * VALUE_SCALE }, // containment burden
        { propertyId: 211, magnitude: 5n * VALUE_SCALE }, // volatility
      ],
    })
    any = true
  }
  if (any) await execute(ctx, tx, admin)
  console.log('registered the drive core and fuel variants')
}

// 2. The three assemblies, each with a 10,000 m³ inventory, power, and the
//    game's admin actions for power and for bridging items in.
{
  const tx = new Transaction()
  for (const p of players) {
    createStorageUnit(tx, world, {
      inGameId: p.inGameId,
      tenant: LOCAL_TENANT,
      componentId: LOCAL_INVENTORY,
      typeId: 1n,
      name: p.name,
      capacity: 10_000n * VALUE_SCALE,
    })
  }
  await execute(ctx, tx, admin)
}
{
  const tx = new Transaction()
  for (const p of players) {
    const entity = tx.object(p.assembly.entity)
    installGenerator(tx, world, entity, {
      componentId: GENERATOR,
      fuelType: items.fuel.typeId,
      maxOutputMw: 15n * POWER_SCALE,
      impulseLimit: 100n * POWER_SCALE,
      volatilityLimit: 1n,
    })
    installFuelBay(tx, world, entity, {
      componentId: FUEL_BAY,
      capacity: 1_000n * VALUE_SCALE,
    })
    installLayout(tx, world, entity, [{ sectionId: 1n, moduleIds: [GRID] }])
    for (const action of [
      'set_power_grid',
      'set_generator',
      'set_fuel_bay',
      'set_desired_state',
    ]) {
      enableAdminAction(tx, world, entity, action, [
        operateGridRequirement(tx, world),
      ])
    }
    enableAdminAction(tx, world, entity, 'deposit_fuel', [
      depositFuelRequirement(tx, world),
    ])
    enableAdminAction(tx, world, entity, BRIDGE_IN, [
      ownerRequirement(tx, world),
      bridgeInRequirement(tx, world, LOCAL_INVENTORY, {}),
    ])
  }
  await execute(ctx, tx, admin)
  console.log('created the station and two ships, with power')
}

// 3. Ownership: the character's cap in the player's wallet (unless another
//    example already minted it), the assembly's cap on the character.
{
  const tx = new Transaction()
  for (const p of players) {
    const character = deriveObjectId(world, {
      id: p.characterId,
      tenant: LOCAL_TENANT,
    })
    const hasCharacterCap = await findAccessCap(
      ctx.client,
      world,
      p.signer.toSuiAddress(),
      character,
    ).then(
      () => true,
      () => false,
    )
    if (!hasCharacterCap) {
      mintAccess(tx, world, {
        entity: character,
        owner: p.signer.toSuiAddress(),
        transferable: false,
      })
    }
    mintAccess(tx, world, {
      entity: p.assembly.entity,
      owner: character,
      transferable: true,
    })
  }
  await execute(ctx, tx, admin)
  console.log('minted the access caps')
}

// 4. Each owner fuels their assembly and switches it on. The game sponsors it.
for (const p of players) {
  const tx = new Transaction()
  await withAssemblyCap(
    tx,
    ctx.client,
    world,
    p.signer.toSuiAddress(),
    p.assembly,
    (cap) => powerOn(tx, p.assembly, cap),
  )
  await executeSponsored(ctx, tx, p.signer, sponsor)
}
console.log('powered everything on')

function powerOn(
  tx: Transaction,
  a: OwnedAssembly,
  cap: Parameters<typeof setFuelBay>[4],
) {
  const entity = tx.object(a.entity)
  const fuel = interact(tx, world, entity, 'deposit_fuel')
  depositFuel(tx, world, entity, fuel, cap, {
    fuelBayId: FUEL_BAY,
    variant: deriveVariantId(world, items.fuel),
    amount: 100n * MASS_UNIT,
  })
  completeRequest(tx, world, entity, fuel)
  const steps: [string, (r: ReturnType<typeof interact>) => void][] = [
    [
      'set_fuel_bay',
      (r) => setFuelBay(tx, world, entity, r, cap, FUEL_BAY, true),
    ],
    ['set_power_grid', (r) => setPowerGrid(tx, world, entity, r, cap, true)],
    [
      'set_generator',
      (r) => setGenerator(tx, world, entity, r, cap, GENERATOR, true),
    ],
    [
      'set_desired_state',
      (r) => setDesiredState(tx, world, entity, r, cap, a.inventory, true),
    ],
  ]
  for (const [action, step] of steps) {
    const request = interact(tx, world, entity, action)
    step(request)
    completeRequest(tx, world, entity, request)
  }
}

// 5. Bridge items in, as the player loading cargo through the airlock.
{
  const loads: [Signer, OwnedAssembly, VariantKeyInput, bigint][] = [
    [ctx.owner, ctx.station, items.fuel, 100n * MASS_UNIT],
    [ctx.borrower, ctx.borrowerShip, items.core, 3n],
    [ctx.friend, ctx.friendShip, items.fuel, 30n * MASS_UNIT],
  ]
  for (const [owner, a, key, quantity] of loads) {
    const tx = new Transaction()
    await withAssemblyCap(
      tx,
      ctx.client,
      world,
      owner.toSuiAddress(),
      a,
      (cap) => {
        const entity = tx.object(a.entity)
        const request = interact(tx, world, entity, BRIDGE_IN)
        verifyOwner(tx, world, entity, request, cap)
        gameItemToChain(tx, world, entity, request, cap, {
          variant: deriveVariantId(world, key),
          quantity,
        })
        completeRequest(tx, world, entity, request)
      },
    )
    await executeSponsored(ctx, tx, owner, sponsor)
  }
  console.log('bridged items in')
}

// 6. Dock both ships at the station.
{
  const tx = new Transaction()
  const station = tx.object(ctx.station.entity)
  dock(tx, world, station, tx.object(ctx.borrowerShip.entity))
  dock(tx, world, station, tx.object(ctx.friendShip.entity))
  await execute(ctx, tx, admin)
  console.log('docked both ships at the station')
}

report('Game setup done', {
  'hock station': ctx.station.entity,
  'borrower ship': ctx.borrowerShip.entity,
  'friend ship': ctx.friendShip.entity,
})
