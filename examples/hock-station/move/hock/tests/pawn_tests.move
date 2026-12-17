#[test_only]
module hock::pawn_tests;

use core::request::{Self, Request};
use hock::pawn::{Self, PawnTicket};
use std::unit_test::assert_eq;
use sui::clock;
use sui::test_scenario::{Self as ts, Scenario};

const BORROWER: address = @0xB;
const FRIEND: address = @0xC;
const HOCKED_AT: u64 = 1_000;
const DAY_MS: u64 = 86_400_000;

fun station(): ID { object::id_from_address(@0x5) }

fun hock_request(): Request {
    request::new_for_testing(
        option::some(station()),
        vector[pawn::issue_requirement(b"drive".to_string(), DAY_MS)],
    )
}

fun redeem_request(station_id: ID, offer: vector<u8>): Request {
    request::new_for_testing(
        option::some(station_id),
        vector[pawn::redeem_requirement(offer.to_string())],
    )
}

/// Start the next transaction as `sender`, with the clock at `ms`.
fun at(scenario: &mut Scenario, sender: address, ms: u64) {
    scenario.next_tx(sender);
    let builder = ts::ctx_builder(scenario).set_clock_timestamp(ms);
    scenario.next_with_context(builder);
}

/// Hock "drive" at `station()` and return the borrower's ticket.
fun hock(scenario: &mut Scenario): PawnTicket {
    at(scenario, BORROWER, HOCKED_AT);
    let mut req = hock_request();
    let ticket = pawn::issue(&mut req, clock::borrow(), scenario.ctx());
    assert_eq!(req.requires().length(), 0);
    req.destroy();
    ticket
}

fun redeem_at(scenario: &mut Scenario, ticket: PawnTicket, station_id: ID, offer: vector<u8>) {
    let mut req = redeem_request(station_id, offer);
    pawn::redeem(&mut req, ticket, clock::borrow(), scenario.ctx());
    assert_eq!(req.requires().length(), 0);
    req.destroy();
}

#[test]
fun issue_returns_a_ticket_for_the_station_and_offer() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    assert_eq!(ticket.station_id(), station());
    assert_eq!(ticket.offer(), b"drive".to_string());
    assert_eq!(ticket.issued_ms(), HOCKED_AT);
    assert_eq!(ticket.due_ms(), HOCKED_AT + DAY_MS);
    transfer::public_transfer(ticket, BORROWER);
    scenario.end();
}

#[test]
fun whoever_holds_the_ticket_redeems_before_the_due_time() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    transfer::public_transfer(ticket, FRIEND);
    at(&mut scenario, FRIEND, HOCKED_AT + DAY_MS - 1);
    let ticket = scenario.take_from_sender<PawnTicket>();
    redeem_at(&mut scenario, ticket, station(), b"drive");
    scenario.end();
}

#[test, expected_failure(abort_code = pawn::EExpired)]
fun redeem_fails_at_the_due_time() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    at(&mut scenario, BORROWER, HOCKED_AT + DAY_MS);
    redeem_at(&mut scenario, ticket, station(), b"drive");
    abort
}

#[test, expected_failure(abort_code = pawn::EWrongStation)]
fun redeem_fails_at_another_station() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    redeem_at(&mut scenario, ticket, object::id_from_address(@0x6), b"drive");
    abort
}

#[test, expected_failure(abort_code = pawn::EWrongOffer)]
fun redeem_fails_for_another_offer() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    redeem_at(&mut scenario, ticket, station(), b"shield");
    abort
}

#[test, expected_failure(abort_code = request::EWrongRequirementType)]
fun issue_cannot_satisfy_a_redeem_requirement() {
    let mut scenario = ts::begin(BORROWER);
    let mut req = redeem_request(station(), b"drive");
    let _ticket = pawn::issue(&mut req, clock::borrow(), scenario.ctx());
    abort
}

#[test]
fun an_expired_ticket_can_be_burned() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    at(&mut scenario, BORROWER, HOCKED_AT + DAY_MS);
    pawn::burn(ticket, clock::borrow());
    scenario.end();
}

#[test, expected_failure(abort_code = pawn::ENotExpired)]
fun a_live_ticket_cannot_be_burned() {
    let mut scenario = ts::begin(BORROWER);
    let ticket = hock(&mut scenario);
    pawn::burn(ticket, clock::borrow());
    abort
}
