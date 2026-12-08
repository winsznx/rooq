## Rooq on Elysium

Rooq runs a second deployment on Elysium testnet, the chain built by Kinetiq for the Hyperliquid ecosystem. It's the same protocol as on Robinhood Chain: the same contracts, the same proofs and the same privacy. What differs is the markets, the collateral and where prices come from.

Open it at [{{elysium_host}}]({{elysium_url}}).

| | Robinhood Chain testnet | Elysium testnet |
| --- | --- | --- |
| App | [{{robinhood_host}}]({{robinhood_url}}) | [{{elysium_host}}]({{elysium_url}}) |
| Chain ID | 46630 | 99801 |
| Gas token | ETH | HYPE |
| Markets | Stock Token spot and perps, BTC and ETH perps | 11 crypto perps |
| Collateral | USDG | tUSDC (test token) |
| Prices | A single relay that Rooq runs | A single relay that Rooq runs, reading Hyperliquid's oracle |

Elysium is an Arbitrum Orbit chain that settles to HyperEVM, and gas is paid in HYPE.

## Markets

Eleven perps are open. There's no spot trading on Elysium yet.

| Market | Tier | Most leverage | Maintenance margin | Largest single position |
| --- | --- | --- | --- | --- |
| BTC, ETH, PAXG | A | about 3x | 20% | 0.5 of the asset |
| HYPE, SOL, ZEC, BNB, AAVE, TAO, LTC, VVV | B | 2x | 35% | 10 of the asset |

Every market charges a 0.06% taker fee, a 1% liquidation penalty and at most 0.01% funding an hour. The worst close spread a maker can commit to is 0.5%. Tier A markets cap open interest at $500,000 and tier B at $100,000.

Each market tracks a reference token whose name ends in "(Mock, no supply)". Nothing is ever minted or traded. The token only names the asset the market's price feed follows.

[Perps](/perps), [Funding and fees](/funding-and-fees) and [Closing and liquidation](/closing-and-liquidation) explain how matching, margin and liquidation work. All of it applies here unchanged.

## Where prices come from

Each market's price comes from Hyperliquid's validator oracle price for that asset. Rooq's price relay reads it from Hyperliquid and posts it on chain when it moves 0.25%, or at least every 30 minutes.

The relay refuses to post when Hyperliquid's oracle price and mark price are more than 2% apart. On chain, the oracle treats any price older than an hour as stale, and Rooq's contracts don't use a stale price as the mark. If prices stop for a long time, the forced exit in [Closing and liquidation](/closing-and-liquidation) still lets you leave.

This is a single relay that Rooq runs. The app labels it **TEST price relay, single operator**. Hyperliquid's on-chain price precompiles aren't on Elysium yet. When they are, contracts can read the price directly instead of trusting a relay.

## Getting started on Elysium

1. **Get HYPE for gas.** Claim test HYPE from the [Elysium faucet](https://elysium.kinetiq.xyz/testnet-faucet). You need it for public transactions like shielding. HYPE on HyperEVM testnet can also be bridged to Elysium.
2. **Connect your wallet** at [{{elysium_host}}]({{elysium_url}}). If it's on another network, Rooq asks you to switch to Elysium testnet.
3. **Get test USDC.** In the Shield dialog, choose **Get test USDC**. It mints up to 10,000 tUSDC to your wallet, once an hour.
4. **Create your private account and shield.** This works the same as on Robinhood Chain. See [Getting started](/getting-started).
5. **Trade.** Pick a market, set size and margin, and place the order. Your browser builds the proof, a relayer sends it, and a maker takes the other side.

Private balances on Elysium and on Robinhood Chain are separate. Tokens you shield on one chain stay in that chain's Rooq contract.

## What the chain shows

On Elysium a trade looks the same as on Robinhood Chain. The relayer's address sends the transaction, it carries no value, and its input is a proof and encrypted notes. Size, margin and liquidation price aren't published. In a market with only one position open, the public funding index can still show its side ([thin markets](/how-privacy-works)).

Shielding and unshielding are public, as on every chain. [How privacy works](/how-privacy-works) lists exactly who can see what.

## Contracts

All contracts are verified on [Sourcify](https://sourcify.dev). Check them on the [Elysium explorer](https://explorer-elysium-testnet.t.conduit.xyz).

| Contract | Address |
| --- | --- |
| PrivatePairs | `0xc6b6f70D313070D07d5858DD6DCD55920b8a0f1C` |
| PrivateSpot | `0x6538A197C8e652124670171B26caC25A1910e11F` |
| PrivateMarkets | `0x0ffE5889aC5f360546127bd3d86b445B40cBD0B6` |
| OracleAdapter | `0x18743eC251Fd6850FCA0aAC52CF362E1057ed7F3` |
| Module registry | `0xB87E2CEa618feB81add494EaCBAFC7680972b902` |
| tUSDC (collateral) | `0xcbC6BE549f982d22e9EDe1484b5A3d43372452Da` |

Governance:

| Role | Address |
| --- | --- |
| Timelock (48 hours) | `0x665736d2b8be0AD287534244c49Fa36a5dFaA5Da` |
| Operations Safe (2 of 3) | `0x736d08e273021fbbcb471fa791726C726386067A` |
| Veto Safe (1 of 3) | `0xaF17E17C9a669AB4329c205C8D3737eB4bF11B89` |
| Price relay operator | `0x109204c94872210cC9D666A284Ba4069c6DE2E55` |

Every change goes through the timelock, and the veto Safe can cancel it during the wait. New modules wait 14 days in the registry before they can be used.

On Elysium, PrivateMarkets is deployed with two risk tiers so its deployment code fits the chain's size limit. The other contracts are built from the same source as on Robinhood Chain.

## API

The private read API and relayer for Elysium are at `https://elysium-api.rooq.trade`. They take the same requests as the Robinhood Chain API described in [API and SDK](/api-and-sdk).

## Testnet

Everything on Elysium is testnet. tUSDC and HYPE here have no value. The [Risks](/risks) page applies in full, and the single price relay above is one more reason to treat prices as test prices.
