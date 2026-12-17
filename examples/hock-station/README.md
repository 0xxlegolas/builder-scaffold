# Hock Station

A storage structure that lends fuel against collateral. A pilot short on fuel docks, hocks a drive
core, and leaves with fuel and a **pawn ticket**. Whoever holds the ticket can come back before it's
due, repay, and get the core back. Miss the deadline and the station keeps the core.

It shows how far **owner actions** on a structure's inventory go: the owner defines the deals once,
and any player runs them from a dApp, signing their own transactions. Every item move is an
on-chain inventory move, so the game sees it.

![The pawn ticket](images/pawn-ticket.svg)

## How it works

Each loan offer is two actions on the station. Each action lists its requirements in order:

| Action           | Requirements                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| `hock:<offer>`   | `pawn::issue` (makes a ticket) → deposit exactly the collateral → withdraw exactly the loan         |
| `redeem:<offer>` | `pawn::redeem` (burns the ticket) → deposit exactly the repayment → withdraw exactly the collateral |

- **The deposit and withdraw rules come from the world.** Hock and redeem are fixed-amount swaps, like
  the trading post's barter. The only Move code here is [`pawn.move`](move/hock/sources/pawn.move).
- **A ticket is an object, not a list entry.** `PawnTicket` stores the station, the offer and the due
  time. It can be sent, sold or gifted; `redeem` checks the station, the offer and the clock, then
  burns it. An expired ticket can only be burned.
- **Foreclosure needs no action.** After the due time the ticket can't redeem, and the core is already
  in the station's inventory.
- **Tickets show in wallets.** `publish:hock` registers a display (name, image, due time) in Sui's
  display registry.
- **The owner is trusted.** The owner's cap can always withdraw from the station, collateral
  included, and can change an offer's terms. The dApp's owner view shows cores held against cores
  owed on live tickets, so players can see whether a station is honest.

A hock is one transaction across three requests: the ship withdraws the core (`ship_withdraw`), the
station runs `hock:<offer>`, and the ship deposits the fuel (`ship_deposit`). The ship must be docked
at the station, because a deposit only accepts items from the same entity or a docked one.

## Run it

```bash
pnpm localnet:start
pnpm install
pnpm all
```

`pnpm all` runs each step and checks its result:

| Step                | What happens                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm game:setup`   | The game stand-in builds a station with 100 kg of fuel, the borrower's ship with 3 drive cores, and a friend's ship with 30 kg of fuel, all docked |
| `pnpm publish:hock` | Publishes `move/hock` and sets up the ticket display                                                                                               |
| `pnpm offers`       | The owner enables `drive` (1 core → 20 kg, repay 22 kg in 24 h) and `flash` (1 core → 5 kg, repay 6 kg in 15 s)                                    |
| `pnpm hock`         | The borrower hocks a core, gets 20 kg and a ticket, and sends the ticket to a friend. Asking for 21 kg is refused                                  |
| `pnpm redeem`       | The friend repays 22 kg from their own ship and gets the core. The ticket can't redeem the wrong offer                                             |
| `pnpm expire`       | The borrower takes a flash loan and lets it run out. The ticket can't redeem, and the borrower burns it                                            |

`pnpm all` needs a fresh network: `pnpm localnet:stop`, then `pnpm localnet:start`.

Then try the dApp:

```bash
pnpm dapp
```

Pick a test account at the top. PLAYER_A sees the owner view (stock, offers, open tickets); PLAYER_B
and PLAYER_C see the player view (hock, their tickets with a countdown, redeem, send, burn). The owner
view reads every live ticket from the GraphQL indexer: redeemed and burned tickets are deleted, so live
tickets are the open loans.

`pnpm move:test` runs the Move unit tests.

## Not yet

- Tested on localnet only. On a server, the game should show item-moved notices to both the station
  owner and the ship owner; that is not verified yet.
- Offers are fixed in [`scripts/src/lib/world.ts`](scripts/src/lib/world.ts). The dApp doesn't read
  an offer's terms back from the chain, so it can't warn when the owner has changed them.
