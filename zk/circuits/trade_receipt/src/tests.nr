// A long of 4 units opened at 250 with 100 USDG of margin. The position is leaf 0 and the taker's payout note is leaf 1
// of an otherwise empty tree.
use crate::main;
use rooq_zk::{
    auth_key, FREE_DOMAIN, h, merkle_root, note_commitment, note_inner, output_rho, owner_tag, Pair, rec_nullifier, T_NODE,
    T_RECEIPT, TREE_DEPTH, WAD,
};
use std::embedded_curve_ops::{EmbeddedCurvePoint, EmbeddedCurveScalar, fixed_base_scalar_mul};

global DEPLOYMENT: Field = 31337;
global USDG: Field = 1_000_000;
global TAKER_SK: Field = 11;
global MAKER_SK: Field = 22;
global MARGIN: Field = 100 * USDG;
global BLIND: Field = 77;
global ALL: Field = 127;

fn key(sk: Field) -> EmbeddedCurvePoint {
    fixed_base_scalar_mul(EmbeddedCurveScalar::from_field(sk))
}

fn position() -> Pair {
    let t = key(TAKER_SK);
    let m = key(MAKER_SK);
    Pair {
        market: 1,
        asset: 0xa0,
        is_short: 0,
        size: 4 * WAD,
        entry: 250 * WAD,
        funding_index: 0x100000000000000000000000000000000,
        close_spread: 30,
        funding_debt: 0,
        debt_by_taker: 0,
        last_reduce: 0,
        updated_at: 1_700_000_000,
        taker_margin: MARGIN,
        maker_margin: 200 * USDG,
        taker_auth: auth_key(TAKER_SK),
        taker_x: t.x,
        taker_y: t.y,
        maker_auth: auth_key(MAKER_SK),
        maker_x: m.x,
        maker_y: m.y,
        rec_nonce: 5,
        blind: 6,
    }
}

fn payout_leaf(pair: Pair, payout: Field, nf: Field) -> Field {
    let owner = owner_tag(pair.taker_auth, key(TAKER_SK));
    note_commitment(DEPLOYMENT, FREE_DOMAIN, pair.asset, payout, note_inner(owner, output_rho(nf, 0, 0), BLIND))
}

/// Paths for leaves 0 and 1 of a tree holding only those two.
fn paths(leaf0: Field, leaf1: Field) -> ([Field; TREE_DEPTH], [Field; TREE_DEPTH]) {
    let mut p0 = [0; TREE_DEPTH];
    let mut p1 = [0; TREE_DEPTH];
    p0[0] = leaf1;
    p1[0] = leaf0;
    let mut z = 0;
    for i in 1..TREE_DEPTH {
        z = h([T_NODE, z, z]);
        p0[i] = z;
        p1[i] = z;
    }
    (p0, p1)
}

struct Shown {
    market: Field,
    is_short: Field,
    size: Field,
    entry: Field,
    margin: Field,
    pnl_negative: Field,
    pnl_abs: Field,
    return_negative: Field,
    return_bps: Field,
}

fn prove(pair: Pair, sk: Field, payout: Field, payout_nf: Field, min_leaf: Field, disclose: Field, shown: Shown) {
    let cm = pair.commit(DEPLOYMENT);
    let leaf1 = payout_leaf(pair, payout, payout_nf);
    let (p0, p1) = paths(cm, leaf1);
    let root = merkle_root(cm, 0, p0);
    main(
        pair, 0, p0, sk, payout, BLIND, 1, p1, root, DEPLOYMENT, min_leaf, 42, h([T_RECEIPT, sk, cm]), disclose, shown.market,
        shown.is_short, shown.size, shown.entry, shown.margin, shown.pnl_negative, shown.pnl_abs, shown.return_negative,
        shown.return_bps,
    );
}

fn nf_of(pair: Pair) -> Field {
    rec_nullifier(pair.commit(DEPLOYMENT), pair.rec_nonce)
}

#[test]
fn shows_everything_for_a_winning_close() {
    // 100 USDG in, 130 USDG out: +30 USDG, +30.00%.
    let pair = position();
    let shown = Shown {
        market: 1, is_short: 0, size: 4 * WAD, entry: 250 * WAD, margin: MARGIN, pnl_negative: 0, pnl_abs: 30 * USDG,
        return_negative: 0, return_bps: 3000,
    };
    prove(pair, TAKER_SK, 130 * USDG, nf_of(pair), 0, ALL, shown);
}

#[test]
fn shows_a_loss_as_negative() {
    // 100 USDG in, 87.654321 out: -12.345679 USDG, -12.34% (floored).
    let pair = position();
    let shown = Shown {
        market: 0, is_short: 0, size: 0, entry: 0, margin: 0, pnl_negative: 1, pnl_abs: 12_345_679, return_negative: 1,
        return_bps: 1234,
    };
    prove(pair, TAKER_SK, 87_654_321, nf_of(pair), 0, 96, shown);
}

#[test]
fn shows_only_the_return_and_zeros_the_rest() {
    let pair = position();
    let shown = Shown { market: 0, is_short: 0, size: 0, entry: 0, margin: 0, pnl_negative: 0, pnl_abs: 0, return_negative: 0, return_bps: 3000 };
    prove(pair, TAKER_SK, 130 * USDG, nf_of(pair), 0, 64, shown);
}

#[test(should_fail_with = "not the taker")]
fn refuses_the_maker() {
    let pair = position();
    let shown = Shown { market: 0, is_short: 0, size: 0, entry: 0, margin: 0, pnl_negative: 0, pnl_abs: 0, return_negative: 0, return_bps: 3000 };
    prove(pair, MAKER_SK, 130 * USDG, nf_of(pair), 0, 64, shown);
}

#[test(should_fail_with = "payout not in tree")]
fn refuses_a_payout_from_another_position() {
    // The note in the tree pays out under a different nullifier, as an update's change note or another close would.
    let pair = position();
    let cm = pair.commit(DEPLOYMENT);
    let leaf1 = payout_leaf(pair, 130 * USDG, nf_of(pair) + 1);
    let (p0, p1) = paths(cm, leaf1);
    let root = merkle_root(cm, 0, p0);
    main(pair, 0, p0, TAKER_SK, 130 * USDG, BLIND, 1, p1, root, DEPLOYMENT, 0, 42, h([T_RECEIPT, TAKER_SK, cm]), 64, 0, 0, 0, 0, 0, 0, 0, 0, 3000);
}

#[test(should_fail_with = "position older than the window")]
fn refuses_a_position_from_before_the_window() {
    let pair = position();
    let shown = Shown { market: 0, is_short: 0, size: 0, entry: 0, margin: 0, pnl_negative: 0, pnl_abs: 0, return_negative: 0, return_bps: 3000 };
    prove(pair, TAKER_SK, 130 * USDG, nf_of(pair), 1, 64, shown);
}

#[test(should_fail)]
fn refuses_a_better_return_than_the_payout() {
    let pair = position();
    let shown = Shown { market: 0, is_short: 0, size: 0, entry: 0, margin: 0, pnl_negative: 0, pnl_abs: 0, return_negative: 0, return_bps: 5000 };
    prove(pair, TAKER_SK, 130 * USDG, nf_of(pair), 0, 64, shown);
}

#[test(should_fail)]
fn refuses_a_hidden_field_that_is_not_zero() {
    // Size is not disclosed (bit 2 unset) but the public input claims it.
    let pair = position();
    let shown = Shown { market: 0, is_short: 0, size: 4 * WAD, entry: 0, margin: 0, pnl_negative: 0, pnl_abs: 0, return_negative: 0, return_bps: 3000 };
    prove(pair, TAKER_SK, 130 * USDG, nf_of(pair), 0, 64, shown);
}
