// A trade receipt: the taker of a position that has ended proves its result, showing only the fields it chooses
// (internal/engineering/zk-receipts/design.md). Checked off chain; no contract consumes it.
//
// The proof shows that the prover holds the position's one-time key, that the position was a leaf of the tree, and that
// the close or liquidation that consumed it paid the taker a note (rho index 0 of that nullifier) which is also a leaf.
// The payout already has fees, close spread and funding applied, so the result is payout - margin, with no risk math
// repeated here. Hidden always: the record, its commitment and nullifier, both leaf indexes, the payout note, every
// key and address, and the exit price (the close event publishes the mark, so an exact exit would find the close).
//
// receipt_nf needs the one-time key, so it is unique per position but can't be computed from chain data or linked to
// the trader's other receipts. statement binds the proof to whoever presents it (for a competition: its id and the
// entrant's handle). min_leaf lets a verifier require the position version and its payout to be newer than a point in
// the tree, which only grows.
use rooq_zk::{
    assert_amount, auth_key, BPS, floor_div, FREE_DOMAIN, h, merkle_root, note_commitment, note_inner, output_rho, owner_tag, Pair,
    point, rec_nullifier, T_RECEIPT, TREE_DEPTH,
};

mod tests;

/// Bits of `disclose`, one per shown field.
global SHOW_MARKET: u32 = 0;
global SHOW_SIDE: u32 = 1;
global SHOW_SIZE: u32 = 2;
global SHOW_ENTRY: u32 = 3;
global SHOW_MARGIN: u32 = 4;
global SHOW_PNL: u32 = 5;
global SHOW_RETURN: u32 = 6;
global DISCLOSE_BITS: u32 = 7;

fn shown(bits: [bool; DISCLOSE_BITS], bit: u32, value: Field) -> Field {
    if bits[bit] { value } else { 0 }
}

fn main(
    pair: Pair,
    pair_index: Field,
    pair_path: [Field; TREE_DEPTH],
    sk: Field,
    payout: Field,
    payout_blind: Field,
    payout_index: Field,
    payout_path: [Field; TREE_DEPTH],
    root: pub Field,
    deployment: pub Field,
    min_leaf: pub Field,
    statement: pub Field,
    receipt_nf: pub Field,
    disclose: pub Field,
    market: pub Field,
    is_short: pub Field,
    size: pub Field,
    entry: pub Field,
    margin: pub Field,
    pnl_negative: pub Field,
    pnl_abs: pub Field,
    return_negative: pub Field,
    return_bps: pub Field,
) {
    assert_eq(auth_key(sk), pair.taker_auth, "not the taker");

    let cm = pair.commit(deployment);
    assert_eq(merkle_root(cm, pair_index, pair_path), root, "position not in tree");
    let nf = rec_nullifier(cm, pair.rec_nonce);

    assert_amount(payout);
    let owner = owner_tag(pair.taker_auth, point(pair.taker_x, pair.taker_y));
    let payout_cm = note_commitment(deployment, FREE_DOMAIN, pair.asset, payout, note_inner(owner, output_rho(nf, 0, 0), payout_blind));
    assert_eq(merkle_root(payout_cm, payout_index, payout_path), root, "payout not in tree");

    // Leaf indexes are below 2^32 (merkle_root takes 32 bits of each), so the comparisons are plain integer order.
    min_leaf.assert_max_bit_size::<TREE_DEPTH>();
    assert(!pair_index.lt(min_leaf), "position older than the window");
    assert(!payout_index.lt(min_leaf), "payout older than the window");

    assert_eq(receipt_nf, h([T_RECEIPT, sk, cm]));

    assert_amount(pair.taker_margin);
    let loss = payout.lt(pair.taker_margin);
    let abs = if loss { pair.taker_margin - payout } else { payout - pair.taker_margin };
    let ret = floor_div(abs * BPS, pair.taker_margin);
    let neg = if loss { 1 } else { 0 };

    let bits: [bool; DISCLOSE_BITS] = disclose.to_le_bits();
    assert_eq(market, shown(bits, SHOW_MARKET, pair.market));
    assert_eq(is_short, shown(bits, SHOW_SIDE, pair.is_short));
    assert_eq(size, shown(bits, SHOW_SIZE, pair.size));
    assert_eq(entry, shown(bits, SHOW_ENTRY, pair.entry));
    assert_eq(margin, shown(bits, SHOW_MARGIN, pair.taker_margin));
    assert_eq(pnl_negative, shown(bits, SHOW_PNL, neg));
    assert_eq(pnl_abs, shown(bits, SHOW_PNL, abs));
    assert_eq(return_negative, shown(bits, SHOW_RETURN, neg));
    assert_eq(return_bps, shown(bits, SHOW_RETURN, ret));
    // statement takes no part in the arithmetic: as a public input it is part of what the proof is checked against, so a
    // proof made for one statement fails verification for any other.
    let _ = statement;
}
