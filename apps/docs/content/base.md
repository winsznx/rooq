## Rooq on Base

Rooq runs a fourth deployment on Base Sepolia, Base's test network. It's the same protocol as on Robinhood Chain, Elysium and BNB Chain: the same proofs, the same privacy and the same contracts. What differs is the markets, the collateral and the gas token.

Open it at [{{base_host}}]({{base_url}}).

| | Robinhood Chain testnet | BNB Chain testnet | Base Sepolia |
| --- | --- | --- | --- |
| App | [{{robinhood_host}}]({{robinhood_url}}) | [{{bnb_host}}]({{bnb_url}}) | [{{base_host}}]({{base_url}}) |
| Chain ID | 46630 | 97 | 84532 |
| Gas token | ETH | tBNB | ETH (Base Sepolia) |
| Markets | Stock Token spot and perps, BTC and ETH perps | 11 crypto perps | 12 perps: crypto, stocks, gold, oil and the S&P 500 |
| Collateral | USDG | tUSDC (test token) | tUSDC (test token) |
| Prices | A single relay that Rooq runs | A single relay that Rooq runs, reading Hyperliquid's oracle | A single relay that Rooq runs, reading Hyperliquid's oracle |

Base is a layer 2 built on the OP Stack. It settles to Ethereum Sepolia, so a transaction is confirmed once Base includes it and final once the batch holding it is final on Ethereum Sepolia.

## Markets

Twelve perps are open. There's no spot trading on Base yet.

| Market | Tier | Most leverage | Maintenance margin | Largest single position |
| --- | --- | --- | --- | --- |
| BTC, ETH, GOLD, SP500 | A | about 3x | 20% | 0.5 of the asset |
| SOL, COIN, TSLA, NVDA, AAPL, HOOD, CRCL, CL | B | 2x | 35% | 10 of the asset |

COIN, TSLA, NVDA, AAPL, HOOD and CRCL track the share prices of Coinbase, Tesla, Nvidia, Apple, Robinhood and Circle. GOLD tracks gold, CL tracks WTI crude oil and SP500 tracks the S&P 500. None of them is a token you can hold: a position pays out in tUSDC, and nothing gives you the share, the metal or the barrel.

Every market charges a 0.06% taker fee, a 1% liquidation penalty and at most 0.01% funding an hour. The worst close spread a maker can commit to is 0.5%. Tier A markets cap open interest at $500,000 and tier B at $100,000.

Each market tracks a reference token whose name ends in "(Mock, no supply)". Nothing is ever minted or traded. The token only names the asset the market's price feed follows.

[Perps](/perps), [Funding and fees](/funding-and-fees) and [Closing and liquidation](/closing-and-liquidation) explain how matching, margin and liquidation work. All of it applies here unchanged.

## Where prices come from

Each market's price is Hyperliquid's validator oracle price for that asset. BTC, ETH and SOL come from Hyperliquid's main market. The stocks, gold, oil and the S&P 500 come from its xyz market, where they're listed as xyz:TSLA, xyz:GOLD, xyz:SP500 and so on. Rooq's price relay reads both and posts each price on chain when it moves 0.25%, or at least every 30 minutes.

Hyperliquid's xyz markets trade around the clock. When US exchanges are closed, at night and on weekends, the price keeps moving with that trading, so it can open away from where the stock closed. Funding, margin and liquidation all use that live price.

The relay refuses to post when Hyperliquid's oracle price and mark price are more than 2% apart. On chain, the oracle treats any price older than an hour as stale, and Rooq's contracts don't use a stale price as the mark. If prices stop for a long time, the forced exit in [Closing and liquidation](/closing-and-liquidation) still lets you leave.

This is a single relay that Rooq runs. The app labels it **TEST price relay, single operator**.

## Getting started on Base

1. **Get Base Sepolia ETH for gas.** Base keeps a [list of faucets](https://docs.base.org/base-chain/network-information/network-faucets). You need it for public transactions like shielding.
2. **Connect your wallet** at [{{base_host}}]({{base_url}}). If it's on another network, Rooq asks you to switch to Base Sepolia.
3. **Get test USDC.** In the Shield dialog, choose **Get test USDC**. It mints up to 10,000 tUSDC to your wallet, once an hour.
4. **Create your private account and shield.** This works the same as on Robinhood Chain. See [Getting started](/getting-started).
5. **Trade.** Pick a market, set size and margin, and place the order. Your browser builds the proof, a relayer sends it, and a maker takes the other side.

Private balances on each chain are separate. Tokens you shield on Base stay in Base's Rooq contract.

## What the chain shows

On Base a trade looks the same as on the other chains. The relayer's address sends the transaction, it carries no value, and its input is a proof and encrypted notes. Size, margin and liquidation price aren't published. In a market with only one position open, the public funding index can still show its side ([thin markets](/how-privacy-works)).

Transactions Rooq's app and services send on Base end with Rooq's Base Builder Code (ERC-8021), a few bytes that tell Base which app the transaction came from. Contracts ignore it, and it carries nothing about you or your trade.

Shielding and unshielding are public, as on every chain. [How privacy works](/how-privacy-works) lists exactly who can see what. Paste any transaction into [Inspect]({{base_url}}/inspect) to see it for yourself.

## Contracts

All contracts are verified on [Sourcify](https://sourcify.dev). Check them on [Basescan](https://sepolia.basescan.org).

| Contract | Address |
| --- | --- |
| PrivatePairs | `0x442a16288D583cA5242b8b7e3Cf145846d27BC57` |
| PrivateSpot | `0xe26E800017072a0B856b7Ed66eb16941Ac05455C` |
| PrivateMarkets | `0x9a31CeBb2bcbD9D2c091C70F2532C72396cB9dc6` |
| KeyPossession | `0x6E92DED7654661360aA2Ecc469949a20800E1f79` |
| OracleAdapter | `0xE64Bd4587B7a8e8b406542943281bA7F3a1c9e3C` |
| Module registry | `0x9e09E03873E2c194E3a3d98c7C5693Fcb6d8420D` |
| tUSDC (collateral) | `0xcbC6BE549f982d22e9EDe1484b5A3d43372452Da` |

Governance:

| Role | Address |
| --- | --- |
| Timelock (48 hours) | `0x665736d2b8be0AD287534244c49Fa36a5dFaA5Da` |
| Operations Safe (2 of 3) | `0xDbE4F5e860F4CCafcb72C144B6806Cd152c7D445` |
| Veto Safe (1 of 3) | `0x17E4A3de5195327367FEa265f8054a8017F560Be` |
| Price relay operator | `0x109204c94872210cC9D666A284Ba4069c6DE2E55` |

Every change goes through the timelock, and the veto Safe can cancel it during the wait. New modules wait 14 days in the registry before they can be used.

Before PrivateMarkets accepts the operator keys that liquidation and fees depend on, each key holder has to prove they hold the key. Base lets one transaction use at most 16,777,216 gas, as BNB Chain does, so each proof is checked in its own transaction by KeyPossession and PrivateMarkets reads the result. It's the same check the other chains run, described on [Rooq on BNB Chain](/bnb#contracts).

As on Elysium and BNB Chain, PrivateMarkets is deployed with two risk tiers. The other contracts are built from the same source as on Robinhood Chain.

## API

The private read API and relayer for Base are at `https://base-api.rooq.trade`. They take the same requests as the Robinhood Chain API described in [API and SDK](/api-and-sdk).

## Testnet

Everything on Base Sepolia is testnet. tUSDC and Base Sepolia ETH here have no value. The [Risks](/risks) page applies in full, and the single price relay above is one more reason to treat prices as test prices.
