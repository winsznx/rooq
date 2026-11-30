// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Where Safe v1.4.1 (SafeL2, SafeProxyFactory, CompatibilityFallbackHandler) lives on a chain, and the exact code
//   expected there. Chains with Safe's own deployment (46630) use the canonical addresses. Chains without it (Elysium
//   testnet 99801 has no Safe singleton factory) get the same bytes through the Arachnid CREATE2 deployer, salt 0, from
//   script/safe-v141/*.initcode.hex. Those files are the `bytecode` fields of @safe-global/safe-contracts@1.4.1
//   (npm integrity sha512-fP1jewywSwsIniM04NsqPyVRFKPMAuirC3ftA/TA4X3Zc5EnwQp/UCJUU2PL/37/z/jMo8UUaJ+pnFNWmMU7dQ==);
//   checked 2026-11-26 that the package's `deployedBytecode` equals the runtime code at the canonical addresses on
//   46630 byte for byte. Either way, `resolve` refuses an address whose runtime code hash differs.
library SafeV141 {
    address internal constant SAFE_L2 = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address internal constant PROXY_FACTORY = 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67;
    address internal constant FALLBACK_HANDLER = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;

    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 internal constant SALT = bytes32(0);

    bytes32 internal constant SAFE_L2_INIT_HASH = 0x3555bd3ee95b1c6605c602740d71efaf200068e0395ccd701ac82ab8e42307bd;
    bytes32 internal constant PROXY_FACTORY_INIT_HASH = 0x596f87ec561ad5ea1c13253af5c91247a713253499b74a5d594537cae42eaaa9;
    bytes32 internal constant FALLBACK_HANDLER_INIT_HASH = 0x5a63128db658d8601220c014848acd6c27b855a0427f0181eb3ba8c25e2d3e95;

    bytes32 internal constant SAFE_L2_CODEHASH = 0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff;
    bytes32 internal constant PROXY_FACTORY_CODEHASH = 0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317;
    bytes32 internal constant FALLBACK_HANDLER_CODEHASH = 0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9;

    struct Addresses {
        address singleton;
        address factory;
        address fallbackHandler;
    }

    /// @dev The CREATE2 addresses the Arachnid deployer gives each contract with salt 0.
    function predicted() internal pure returns (Addresses memory a) {
        a.singleton = _create2(SAFE_L2_INIT_HASH);
        a.factory = _create2(PROXY_FACTORY_INIT_HASH);
        a.fallbackHandler = _create2(FALLBACK_HANDLER_INIT_HASH);
    }

    /// @dev Canonical addresses where Safe deployed them, otherwise the CREATE2 copies. Reverts unless all three hold the
    ///      expected runtime code.
    ///      Local anvil (31337) keeps the canonical addresses with whatever code a test or setup put there (anvil_setCode,
    ///      vm.etch), as before; only their presence is checked.
    function resolve() internal view returns (Addresses memory a) {
        if (block.chainid == 31337) {
            require(SAFE_L2.code.length != 0 && PROXY_FACTORY.code.length != 0, "no Safe v1.4.1 at the canonical addresses");
            return Addresses(SAFE_L2, PROXY_FACTORY, FALLBACK_HANDLER);
        }
        a = SAFE_L2.code.length != 0 ? Addresses(SAFE_L2, PROXY_FACTORY, FALLBACK_HANDLER) : predicted();
        require(a.singleton.codehash == SAFE_L2_CODEHASH, "SafeL2 v1.4.1 code missing or different");
        require(a.factory.codehash == PROXY_FACTORY_CODEHASH, "SafeProxyFactory v1.4.1 code missing or different");
        require(a.fallbackHandler.codehash == FALLBACK_HANDLER_CODEHASH, "CompatibilityFallbackHandler v1.4.1 code missing or different");
    }

    function _create2(bytes32 initHash) private pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_DEPLOYER, SALT, initHash)))));
    }
}
