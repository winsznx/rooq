// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {MockERC20} from "../src/tokens/MockERC20.sol";

/// Test tokens for a testnet with no canonical stablecoin or wrapped market assets to use: Elysium (99801), BNB Chain (97)
/// and Base Sepolia (84532).
///   collateral: Test USDC, 6 decimals, public faucet of up to 10,000 per hour per address. The deployer can mint, for the
///               maker's backing.
///   markers:    one zero-supply reference token per perps market in PERP_SYMBOLS. A market's oracle feed names a
///               base token; nothing is ever minted or traded, the same way BTC on 46630 uses "Rooq TEST BTC reference (Mock,
///               no supply)".
/// Writes deployments/tokens-<chain id>.json with `collateral` and one key per symbol. Every name says Mock or Test so none can
/// pass for a real asset.
contract DeployTestTokens is Script {
    uint256 internal constant USDC_FAUCET_LIMIT = 10_000e6;

    function run() external returns (address usdc, address[] memory markers) {
        require(block.chainid == 99801 || block.chainid == 97 || block.chainid == 84532, "unsupported chain");
        string[] memory symbols = vm.envString("PERP_SYMBOLS", ",");
        require(symbols.length != 0, "PERP_SYMBOLS is empty");
        markers = new address[](symbols.length);
        vm.startBroadcast(vm.envUint("DEPLOYER_PRIVATE_KEY"));
        usdc = address(new MockERC20("Test USDC (Mock, Rooq testnet)", "tUSDC", 6, USDC_FAUCET_LIMIT));
        for (uint256 i; i < symbols.length; i++) {
            string memory s = symbols[i];
            markers[i] = address(new MockERC20(string.concat("Rooq TEST ", s, " reference (Mock, no supply)"), string.concat("m", s, "-REF"), 18, 0));
        }
        vm.stopBroadcast();

        string memory o = "tokens";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeString(o, "symbols", symbols);
        for (uint256 i; i < symbols.length; i++) vm.serializeAddress(o, symbols[i], markers[i]);
        string memory json = vm.serializeAddress(o, "collateral", usdc);
        vm.writeJson(json, vm.envOr("TOKENS_OUT", string.concat("deployments/tokens-", vm.toString(block.chainid), ".json")));
        console2.log("Test USDC", usdc);
        for (uint256 i; i < symbols.length; i++) console2.log(symbols[i], markers[i]);
    }
}
