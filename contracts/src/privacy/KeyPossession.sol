// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IHonkVerifier} from "./ShieldedPool.sol";

/// @notice Records key_pop proofs one transaction at a time, so a contract that needs several can read them instead of verifying
///         them all in one call. Chains that cap a transaction's gas (EIP-7825, 2^24 on BNB Chain) can't fit PrivateMarkets'
///         creation with its four genesis proofs checked inline. A record is only ever a proof this contract's verifier accepted,
///         so anyone may submit one.
contract KeyPossession {
    IHonkVerifier public immutable verifier;
    mapping(bytes32 statement => bool) public proven;

    event KeyProven(uint256 indexed deploymentId, uint256 indexed epoch, uint8 slot, uint256 x, uint256 y);

    error ProofRefused(uint8 slot);

    constructor(IHonkVerifier verifier_) {
        verifier = verifier_;
    }

    /// @notice Checks a key_pop proof that the holder of key (x, y) can use it for `slot` from `epoch` of `deploymentId`.
    function prove(uint256 deploymentId, uint256 epoch, uint8 slot, uint256 x, uint256 y, bytes calldata proof) external {
        bytes32[] memory inputs = new bytes32[](5);
        inputs[0] = bytes32(deploymentId);
        inputs[1] = bytes32(epoch);
        inputs[2] = bytes32(uint256(slot));
        inputs[3] = bytes32(x);
        inputs[4] = bytes32(y);
        // The verifier reverts on a malformed proof; that and a refused proof are the same failure here.
        bool ok;
        try verifier.verify(proof, inputs) returns (bool accepted) {
            ok = accepted;
        } catch {
            ok = false;
        }
        if (!ok) revert ProofRefused(slot);
        proven[statementOf(deploymentId, epoch, slot, x, y)] = true;
        emit KeyProven(deploymentId, epoch, slot, x, y);
    }

    function held(uint256 deploymentId, uint256 epoch, uint8 slot, uint256 x, uint256 y) external view returns (bool) {
        return proven[statementOf(deploymentId, epoch, slot, x, y)];
    }

    function statementOf(uint256 deploymentId, uint256 epoch, uint8 slot, uint256 x, uint256 y) public pure returns (bytes32) {
        return keccak256(abi.encode(deploymentId, epoch, slot, x, y));
    }
}
