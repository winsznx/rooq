// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {SafeV141} from "./SafeV141.sol";

/// Puts Safe v1.4.1 on a chain that lacks Safe's own deployment, through the Arachnid CREATE2 deployer with salt 0, from the
/// init code in script/safe-v141 (provenance in SafeV141.sol). Idempotent: a contract already at its address is left alone.
/// Each init file is hashed before use and each result is checked against the pinned runtime code hash, so a changed file or
/// a different contract at the address stops the run.
contract DeploySafeV141 is Script {
    function run() external returns (SafeV141.Addresses memory a) {
        require(block.chainid == 99801, "unsupported chain");
        require(SafeV141.SAFE_L2.code.length == 0, "canonical Safe v1.4.1 is already deployed on this chain");
        require(SafeV141.CREATE2_DEPLOYER.code.length != 0, "no CREATE2 deployer on this chain");
        a = SafeV141.predicted();
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        _put("safe-l2", SafeV141.SAFE_L2_INIT_HASH, a.singleton);
        _put("proxy-factory", SafeV141.PROXY_FACTORY_INIT_HASH, a.factory);
        _put("fallback-handler", SafeV141.FALLBACK_HANDLER_INIT_HASH, a.fallbackHandler);
        vm.stopBroadcast();
        SafeV141.resolve();
        console2.log("SafeL2", a.singleton);
        console2.log("SafeProxyFactory", a.factory);
        console2.log("CompatibilityFallbackHandler", a.fallbackHandler);
    }

    function _put(string memory name, bytes32 initHash, address expected) internal {
        if (expected.code.length != 0) return;
        bytes memory init = vm.parseBytes(vm.readFile(string.concat("script/safe-v141/", name, ".initcode.hex")));
        require(keccak256(init) == initHash, string.concat(name, " init code differs from the pinned hash"));
        (bool ok, bytes memory out) = SafeV141.CREATE2_DEPLOYER.call(abi.encodePacked(SafeV141.SALT, init));
        require(ok && out.length == 20 && address(bytes20(out)) == expected, string.concat(name, " CREATE2 deploy failed"));
    }
}
