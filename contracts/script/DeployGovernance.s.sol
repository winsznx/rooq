// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {SafeV141} from "./SafeV141.sol";

interface ISafeProxyFactory {
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce) external returns (address proxy);
    function proxyCreationCode() external pure returns (bytes memory);
}

interface ISafe {
    function setup(
        address[] calldata owners,
        uint256 threshold,
        address to,
        bytes calldata data,
        address fallbackHandler,
        address paymentToken,
        uint256 payment,
        address payable paymentReceiver
    ) external;
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
}

/// Creates the governance holders once per chain, reused across privacy deployments: a 2-of-3 governance Safe, a 1-of-3
/// veto Safe with the same owners, and a TimelockController (48 hours) that the governance Safe proposes to, cancels on and
/// executes from. The timelock administers itself, so changing its roles or delay is itself a 48-hour operation.
///   SAFE_OWNERS:     the three owner addresses, comma separated. Public addresses only; signer keys never touch this script.
///   GOVERNANCE_OUT:  output path, default deployments/governance-<chainid>.json.
/// Safe v1.4.1 comes from SafeV141.resolve: canonical addresses where Safe deployed them, otherwise the CREATE2 copies that
/// DeploySafeV141.s.sol puts down (Elysium testnet). Either way the runtime code hashes are checked; nothing here fakes them.
contract DeployGovernance is Script {
    uint256 public constant TIMELOCK_DELAY = 48 hours;
    uint256 public constant GOVERNANCE_THRESHOLD = 2;
    uint256 public constant VETO_THRESHOLD = 1;
    uint256 internal constant SALT_GOVERNANCE = uint256(keccak256("rooq.governance.safe.v1"));
    uint256 internal constant SALT_VETO = uint256(keccak256("rooq.governance.veto.v1"));

    function run() external returns (address timelock, address safe, address vetoSafe) {
        require(block.chainid == 31337 || block.chainid == 46630 || block.chainid == 99801 || block.chainid == 97 || block.chainid == 84532, "unsupported chain");
        SafeV141.Addresses memory safeCode = SafeV141.resolve();
        address[] memory owners = vm.envAddress("SAFE_OWNERS", ",");
        require(owners.length == 3, "SAFE_OWNERS must list three addresses");

        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        safe = _safe(safeCode, owners, GOVERNANCE_THRESHOLD, SALT_GOVERNANCE);
        vetoSafe = _safe(safeCode, owners, VETO_THRESHOLD, SALT_VETO);
        address[] memory holders = new address[](1);
        holders[0] = safe;
        timelock = address(new TimelockController(TIMELOCK_DELAY, holders, holders, address(0)));
        vm.stopBroadcast();

        require(ISafe(safe).getThreshold() == GOVERNANCE_THRESHOLD && ISafe(vetoSafe).getThreshold() == VETO_THRESHOLD, "threshold mismatch");
        _write(timelock, safe, vetoSafe, owners, safeCode.singleton);
        console2.log("TimelockController", timelock);
        console2.log("Governance Safe", safe);
        console2.log("Veto Safe", vetoSafe);
    }

    /// @dev Reuses a Safe an earlier, interrupted run already created: the factory's CREATE2 address depends only on the
    ///      singleton, the initializer and the salt, all fixed here, so a second create would revert.
    function _safe(SafeV141.Addresses memory code, address[] memory owners, uint256 threshold, uint256 salt) internal returns (address) {
        bytes memory init = abi.encodeCall(ISafe.setup, (owners, threshold, address(0), "", code.fallbackHandler, address(0), 0, payable(address(0))));
        if (block.chainid != 31337) {
            address existing = _predictProxy(code, init, salt);
            if (existing.code.length != 0) return existing;
        }
        return ISafeProxyFactory(code.factory).createProxyWithNonce(code.singleton, init, salt);
    }

    /// @dev SafeProxyFactory v1.4.1 deployProxy: CREATE2 with salt keccak256(keccak256(initializer), saltNonce) over the proxy
    ///      creation code followed by the singleton address.
    function _predictProxy(SafeV141.Addresses memory code, bytes memory init, uint256 saltNonce) internal view returns (address) {
        bytes32 salt = keccak256(abi.encodePacked(keccak256(init), saltNonce));
        bytes memory creation = abi.encodePacked(ISafeProxyFactory(code.factory).proxyCreationCode(), uint256(uint160(code.singleton)));
        return vm.computeCreate2Address(salt, keccak256(creation), code.factory);
    }

    function _write(address timelock, address safe, address vetoSafe, address[] memory owners, address singleton) internal {
        string memory o = "governance";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "timelock", timelock);
        vm.serializeUint(o, "minDelay", TimelockController(payable(timelock)).getMinDelay());
        vm.serializeAddress(o, "safe", safe);
        vm.serializeUint(o, "safeThreshold", GOVERNANCE_THRESHOLD);
        vm.serializeAddress(o, "vetoSafe", vetoSafe);
        vm.serializeUint(o, "vetoThreshold", VETO_THRESHOLD);
        vm.serializeAddress(o, "safeSingleton", singleton);
        string memory json = vm.serializeAddress(o, "safeOwners", owners);
        string memory fallbackOut = string.concat("deployments/governance-", vm.toString(block.chainid), ".json");
        vm.writeJson(json, vm.envOr("GOVERNANCE_OUT", fallbackOut));
    }
}
