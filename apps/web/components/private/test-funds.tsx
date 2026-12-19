"use client";

import { FAUCETS } from "@rooq/config";
import { formatFixed } from "@rooq/sdk";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseAbi, type Abi } from "viem";
import { useAccount } from "wagmi";
import { CHAIN_CONFIG, ENV, txUrl } from "@/lib/env";
import { claimTestUsdg } from "@/lib/faucet";
import { CRYPTO_NETWORK } from "@/lib/network";
import { PRIVATE_DEPLOYMENT_PIN, PRIVATE_NOT_DEPLOYED } from "@/lib/private/config";
import { privatePublicClient } from "@/lib/private/public-client";
import { useTxRunner } from "@/lib/tx";
import { useNow } from "@/lib/use-now";
import { TxProgress } from "@/components/feedback/tx-progress";

/** contracts/src/tokens/MockERC20.sol. The limit is a constructor argument, so it's read, never assumed. */
const FAUCET_ABI = parseAbi([
  "function faucet(uint256 amount)",
  "function faucetLimit() view returns (uint256)",
  "function FAUCET_COOLDOWN() view returns (uint256)",
  "function lastFaucetAt(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

/** Where this network's test money comes from. `lead` opens the sentence, so each surface keeps its own wording. */
export function FaucetNote({ lead }: { lead: "shield" | "guide" }) {
  if (CRYPTO_NETWORK) {
    const gas = CHAIN_CONFIG.nativeCurrency.symbol;
    return (
      <>
        {lead === "shield" ? `Need test funds? ${gas} for gas comes from the ` : `Get free test ${gas} for gas from the `}
        <a href={CRYPTO_NETWORK.gasFaucetUrl} target="_blank" rel="noreferrer">{CRYPTO_NETWORK.gasFaucetLabel}</a>
        {lead === "shield" ? ". Test USDC comes from the button below." : ". Test USDC comes from Get test USDC in the Shield dialog. Then shield it."}
      </>
    );
  }
  return lead === "shield" ? (
    <>
      Need test funds? Get test USDG from the button below. Stock Tokens come from the <a href={FAUCETS.robinhood} target="_blank" rel="noreferrer">Robinhood Chain faucet</a>, and USDG also from the{" "}
      <a href={FAUCETS.paxos} target="_blank" rel="noreferrer">Paxos faucet</a>.
    </>
  ) : (
    <>
      Tap Get test USDG in the Shield dialog, then shield it. Stock Tokens come from the{" "}
      <a href={FAUCETS.robinhood} target="_blank" rel="noreferrer">Robinhood Chain faucet</a>.
    </>
  );
}

/**
 * Mints the faucet limit of the collateral fixture to the connected wallet. Crypto networks only: their collateral is a MockERC20
 * with a public, rate-limited faucet. Hidden until the deployment pin names the token, so it never calls a zero address.
 */
export function GetTestUsdc() {
  if (PRIVATE_NOT_DEPLOYED || !PRIVATE_DEPLOYMENT_PIN) return null;
  if (CRYPTO_NETWORK) return <FaucetButton token={PRIVATE_DEPLOYMENT_PIN.asset} />;
  return ENV === "testnet" ? <RooqFaucetButton /> : null;
}

/** Robinhood Chain's USDG is Paxos's token, so it can't be minted here: Rooq's faucet service sends it from a funded wallet. */
function RooqFaucetButton() {
  const { address } = useAccount();
  const queries = useQueryClient();
  const claim = useMutation({
    mutationFn: (to: string) => claimTestUsdg(to),
    onSuccess: () => void queries.invalidateQueries({ predicate: (q) => ["balance", "readContract", "readContracts"].includes(String(q.queryKey[0])) }),
  });
  if (!address) return null;
  const done = claim.data;
  const link = done ? txUrl(done.tx) : null;
  return (
    <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
      <button type="button" className="btn btn-block" disabled={claim.isPending || done !== undefined} onClick={() => claim.mutate(address)}>
        {claim.isPending ? "Sending test USDG" : "Get test USDG"}
      </button>
      {done ? (
        <p className="t-small faint" style={{ margin: 0 }}>
          Sent {formatFixed(BigInt(done.amount), 6, 0)} USDG{done.gasTx ? " and a little ETH for gas" : ""} to your wallet.{" "}
          {link ? <a href={link} target="_blank" rel="noreferrer">View transaction</a> : null} Next: Shield it to trade privately.
        </p>
      ) : (
        <p className="t-small faint" style={{ margin: 0 }}>{claim.error ? claim.error.message : "Sends test USDG to your wallet, once a day."}</p>
      )}
    </div>
  );
}

function minutes(seconds: number): string {
  const m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? "1 minute" : `${m} minutes`;
}

function FaucetButton({ token }: { token: `0x${string}` }) {
  const { address } = useAccount();
  const now = useNow();
  const { run, steps, busy } = useTxRunner(privatePublicClient);
  const state = useQuery({
    queryKey: ["test-usdc-faucet", token, address ?? null],
    enabled: address !== undefined,
    queryFn: async () => {
      if (!address) throw new Error("no wallet connected");
      const at = { address: token, abi: FAUCET_ABI } as const;
      const [limit, cooldown, decimals, symbol, last] = await Promise.all([
        privatePublicClient.readContract({ ...at, functionName: "faucetLimit" }),
        privatePublicClient.readContract({ ...at, functionName: "FAUCET_COOLDOWN" }),
        privatePublicClient.readContract({ ...at, functionName: "decimals" }),
        privatePublicClient.readContract({ ...at, functionName: "symbol" }),
        privatePublicClient.readContract({ ...at, functionName: "lastFaucetAt", args: [address] }),
      ]);
      return { limit, decimals, symbol, cooldown: Number(cooldown), availableAt: last === 0n ? 0 : Number(last + cooldown) };
    },
  });
  const data = state.data;
  const waitSeconds = data ? data.availableAt - now : 0;
  const amountText = data ? `${formatFixed(data.limit, data.decimals, 0)} ${data.symbol}` : null;

  // The dialog's own wallet gate asks to connect; a second connect button here would only repeat it.
  if (!address) return null;

  const go = async () => {
    if (!data || data.limit === 0n) return;
    const receipts = await run([{ label: `Get ${amountText}`, address: token, abi: FAUCET_ABI as Abi, functionName: "faucet", args: [data.limit] }], { title: "Get test USDC", kind: "funds" });
    if (receipts) await state.refetch();
  };

  return (
    <div className="stack" style={{ "--gap": "8px" } as React.CSSProperties}>
      <button type="button" className="btn btn-block" disabled={busy || !data || data.limit === 0n || waitSeconds > 0} onClick={() => void go()}>
        {busy ? "Check your wallet" : "Get test USDC"}
      </button>
      {data && data.limit === 0n ? <p className="t-small faint" style={{ margin: 0 }}>This token&apos;s faucet is turned off.</p> : null}
      {data && data.limit > 0n ? (
        <p className="t-small faint" style={{ margin: 0 }}>
          {waitSeconds > 0 ? `You can get more in ${minutes(waitSeconds)}.` : `Sends ${amountText} to your wallet. You can ask again after ${minutes(data.cooldown)}.`}
        </p>
      ) : null}
      {state.isError ? <p className="t-small faint" style={{ margin: 0 }}>The test USDC faucet can&apos;t be read right now.</p> : null}
      <TxProgress steps={steps} />
    </div>
  );
}
