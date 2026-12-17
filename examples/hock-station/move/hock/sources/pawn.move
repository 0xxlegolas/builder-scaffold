/// Pawn tickets for a hock station: a structure that lends items against
/// collateral held in its inventory.
///
/// The owner exposes each loan offer as two actions on the station:
/// - `hock:<offer>`: `issue_requirement`, then deposit the collateral, then
///   withdraw the loan. `issue` returns a `PawnTicket`.
/// - `redeem:<offer>`: `redeem_requirement`, then deposit the repayment, then
///   withdraw the collateral. `redeem` burns a matching, unexpired ticket.
///
/// The amounts are the actions' deposit and withdraw rules. Whoever holds a
/// ticket can redeem it, so tickets can be sold or given away. After the due
/// time a ticket can no longer redeem and the collateral stays with the owner.
module hock::pawn;

use core::request::{Self, Request};
use core::requirement::{Self, Requirement};
use std::string::String;
use sui::bcs;
use sui::clock::Clock;
use sui::display_registry::{DisplayCap, DisplayRegistry};
use sui::event;
use sui::package::{Self, Publisher};

#[error(code = 0)]
const EWrongStation: vector<u8> = b"The ticket was issued by another station";
#[error(code = 1)]
const EWrongOffer: vector<u8> = b"The ticket is for another offer";
#[error(code = 2)]
const EExpired: vector<u8> = b"The ticket is past its due time";
#[error(code = 3)]
const ENotExpired: vector<u8> = b"The ticket can still be redeemed";
#[error(code = 4)]
const ENoStation: vector<u8> = b"The request is not for a station";

public struct PAWN has drop {}

/// A claim on hocked collateral, redeemable at `station_id` until `due_ms`.
public struct PawnTicket has key, store {
    id: UID,
    station_id: ID,
    offer: String,
    issued_ms: u64,
    due_ms: u64,
}

/// Requirement: issue a ticket for `offer`, due `term_ms` after the hock.
public struct Issue has drop {
    offer: String,
    term_ms: u64,
}

/// Requirement: burn an unexpired ticket for `offer` from this station.
public struct Redeem has drop {
    offer: String,
}

public struct TicketIssued has copy, drop {
    ticket_id: ID,
    station_id: ID,
    offer: String,
    due_ms: u64,
}

public struct TicketRedeemed has copy, drop {
    ticket_id: ID,
    station_id: ID,
    offer: String,
    redeemer: address,
}

public struct TicketBurned has copy, drop {
    ticket_id: ID,
    station_id: ID,
}

fun init(otw: PAWN, ctx: &mut TxContext) {
    transfer::public_transfer(package::claim(otw, ctx), ctx.sender());
}

/// Show tickets in wallets and explorers. Run once after publishing, with the
/// package's `Publisher`; the returned cap edits the fields later.
public fun create_display(
    registry: &mut DisplayRegistry,
    publisher: &mut Publisher,
    ctx: &mut TxContext,
): DisplayCap<PawnTicket> {
    let (mut display, cap) = registry.new_with_publisher<PawnTicket>(publisher, ctx);
    display.set(&cap, b"name".to_string(), b"Pawn Ticket: {offer}".to_string());
    display.set(
        &cap,
        b"description".to_string(),
        b"Redeem at station {station_id} before {due_ms} (ms since epoch).".to_string(),
    );
    display.set(
        &cap,
        b"image_url".to_string(),
        b"https://raw.githubusercontent.com/evefrontier/builder-scaffold/main/examples/hock-station/images/pawn-ticket.svg".to_string(),
    );
    display.share();
    cap
}

public fun issue_requirement(offer: String, term_ms: u64): Requirement {
    requirement::from_config(option::none(), Issue { offer, term_ms })
}

public fun redeem_requirement(offer: String): Requirement {
    requirement::from_config(option::none(), Redeem { offer })
}

/// Handler for `Issue`: a ticket for this station and offer, due `term_ms`
/// from now. The caller decides who gets it.
public fun issue(req: &mut Request, clock: &Clock, ctx: &mut TxContext): PawnTicket {
    let (requirement, frame) = req.take_next(internal::permit<Issue>());
    let mut data = bcs::new(requirement.data());
    let offer = data.peel_vec_u8().to_string();
    let term_ms = data.peel_u64();
    let station_id = station(req);
    let issued_ms = clock.timestamp_ms();
    let ticket = PawnTicket {
        id: object::new(ctx),
        station_id,
        offer,
        issued_ms,
        due_ms: issued_ms + term_ms,
    };
    event::emit(TicketIssued {
        ticket_id: object::id(&ticket),
        station_id,
        offer,
        due_ms: ticket.due_ms,
    });
    request::destroy_empty_frame(frame);
    ticket
}

/// Handler for `Redeem`: burn `ticket` if it is for this station and offer
/// and not yet due.
public fun redeem(req: &mut Request, ticket: PawnTicket, clock: &Clock, ctx: &TxContext) {
    let (requirement, frame) = req.take_next(internal::permit<Redeem>());
    let offer = bcs::new(requirement.data()).peel_vec_u8().to_string();
    assert!(ticket.station_id == station(req), EWrongStation);
    assert!(ticket.offer == offer, EWrongOffer);
    assert!(clock.timestamp_ms() < ticket.due_ms, EExpired);
    let PawnTicket { id, station_id, offer, .. } = ticket;
    event::emit(TicketRedeemed {
        ticket_id: id.to_inner(),
        station_id,
        offer,
        redeemer: ctx.sender(),
    });
    id.delete();
    request::destroy_empty_frame(frame);
}

/// Destroy a ticket that is past its due time.
public fun burn(ticket: PawnTicket, clock: &Clock) {
    assert!(clock.timestamp_ms() >= ticket.due_ms, ENotExpired);
    let PawnTicket { id, station_id, .. } = ticket;
    event::emit(TicketBurned { ticket_id: id.to_inner(), station_id });
    id.delete();
}

fun station(req: &Request): ID {
    let station = req.entity_id();
    assert!(station.is_some(), ENoStation);
    station.destroy_some()
}

public fun station_id(t: &PawnTicket): ID { t.station_id }

public fun offer(t: &PawnTicket): String { t.offer }

public fun issued_ms(t: &PawnTicket): u64 { t.issued_ms }

public fun due_ms(t: &PawnTicket): u64 { t.due_ms }

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(PAWN {}, ctx) }
