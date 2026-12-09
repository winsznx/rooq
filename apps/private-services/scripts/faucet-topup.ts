/**
 * Moves test USDG (and optionally gas ETH) from the deployer to the faucet hot wallet, so the daily faucet-wallet sweep
 * keeps /v1/faucet funded. The deployer key comes from DEPLOYER_KEY and is never printed.
 *
 *   DEPLOYER_KEY=$(security find-generic-password -s rooq-testnet-46630-deployer -w) \
 *     bun scripts/faucet-topup.ts --to 0xFaucet... --usdg 1000 [--eth 0.2] [--rpc https://rpc.testnet.chain.robinhood.com]
 */
import { parseArgs } from "node:util";
import { createPublicClient, createWalletClient, defineChain, formatUnits, getAddress, http, isAddress, parseAbi, parseEther, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const USDG = "0x7E955252E15c84f5768B83c41a71F9eba181802F";
const USDG_DECIMALS = 6;
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address to, uint256 amount) returns (bool)"]);

const { values } = parseArgs({
  options: {
    to: { type: "string" },
    usdg: { type: "string", default: "0" },
    eth: { type: "string", default: "0" },
    rpc: { type: "string", default: "https://rpc.testnet.chain.robinhood.com" },
  },
});

const key = process.env.DEPLOYER_KEY?.trim();
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("DEPLOYER_KEY must be set to the deployer's 32-byte hex key");
if (!values.to || !isAddress(values.to, { strict: false })) throw new Error("--to must be the faucet wallet address");
const to = getAddress(values.to);
const usdg = parseUnits(values.usdg, USDG_DECIMALS);
const eth = parseEther(values.eth);
if (usdg === 0n && eth === 0n) throw new Error("nothing to send: pass --usdg and/or --eth");

const chain = defineChain({ id: 46630, name: "Robinhood Chain testnet", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [values.rpc] } } });
const client = createPublicClient({ chain, transport: http(values.rpc) });
const account = privateKeyToAccount(key as Hex);
const wallet = createWalletClient({ account, chain, transport: http(values.rpc) });

const [have, haveEth] = await Promise.all([
  client.readContract({ address: USDG, abi: ERC20, functionName: "balanceOf", args: [account.address] }),
  client.getBalance({ address: account.address }),
]);
if (have < usdg) throw new Error(`deployer holds ${formatUnits(have, USDG_DECIMALS)} USDG, less than ${values.usdg}`);
if (haveEth < eth) throw new Error(`deployer holds ${formatUnits(haveEth, 18)} ETH, less than ${values.eth}`);

async function mined(label: string, hash: Hex): Promise<void> {
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  console.log(`${label} ${hash}`);
}

if (usdg > 0n) await mined(`sent ${values.usdg} USDG`, await wallet.writeContract({ address: USDG, abi: ERC20, functionName: "transfer", args: [to, usdg] }));
if (eth > 0n) await mined(`sent ${values.eth} ETH`, await wallet.sendTransaction({ to, value: eth }));

const [faucetUsdg, faucetEth] = await Promise.all([
  client.readContract({ address: USDG, abi: ERC20, functionName: "balanceOf", args: [to] }),
  client.getBalance({ address: to }),
]);
console.log(`faucet ${to} now holds ${formatUnits(faucetUsdg, USDG_DECIMALS)} USDG and ${formatUnits(faucetEth, 18)} ETH`);
