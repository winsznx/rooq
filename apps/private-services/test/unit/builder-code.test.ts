import { describe, expect, test } from "bun:test";
import { Attribution } from "ox/erc8021";
import { decodeFunctionData, encodeFunctionData, parseAbi, type Hex } from "viem";
import { BASE_SEPOLIA, BNB_TESTNET, ELYSIUM_TESTNET, ROBINHOOD_TESTNET } from "@rooq/config";
import { builderDataSuffix, withDataSuffix } from "../../src/lib/builder-code";

const CODE = "bc_a1b2c3d4";
const ERC_8021_MARKER = "80218021802180218021802180218021";
const FEED_ABI = parseAbi(["function setAnswer(int256 answer)"]);
const SET_ANSWER: Hex = encodeFunctionData({ abi: FEED_ABI, functionName: "setAnswer", args: [6_008_306_000_000n] });

describe("Base Builder Code (ERC-8021)", () => {
  test("on Base Sepolia a service's calldata ends with the code and the ERC-8021 marker", () => {
    // #given the code base.dev issued, on Base Sepolia
    const suffix = builderDataSuffix(BASE_SEPOLIA.chainId, { BASE_BUILDER_CODE: CODE });
    // #when a service builds a transaction's calldata
    const data = withDataSuffix(SET_ANSWER, suffix);
    // #then the call is unchanged, the code follows it, and an indexer reads the code back
    expect(data.startsWith(SET_ANSWER)).toBe(true);
    expect(data.endsWith(ERC_8021_MARKER)).toBe(true);
    expect(Attribution.fromData(data)).toEqual({ codes: [CODE], id: 0 });
    expect(decodeFunctionData({ abi: FEED_ABI, data }).args).toEqual([6_008_306_000_000n]);
  });

  test("Robinhood Chain, BNB Chain and Elysium calldata stays exactly as it was, even with the code set", () => {
    const chains = [ROBINHOOD_TESTNET, BNB_TESTNET, ELYSIUM_TESTNET].map((c) => c.chainId);
    const suffixes = chains.map((id) => builderDataSuffix(id, { BASE_BUILDER_CODE: CODE }));
    expect(suffixes).toEqual([undefined, undefined, undefined]);
    expect(suffixes.map((s) => withDataSuffix(SET_ANSWER, s))).toEqual([SET_ANSWER, SET_ANSWER, SET_ANSWER]);
  });

  test("no code set means no suffix on Base either", () => {
    expect([builderDataSuffix(BASE_SEPOLIA.chainId, {}), builderDataSuffix(BASE_SEPOLIA.chainId, { BASE_BUILDER_CODE: "  " })]).toEqual([undefined, undefined]);
  });

  test("a code that would encode as two codes, or not at all, stops the service at startup", () => {
    for (const bad of ["bc_one,bc_two", "bc a1", "x".repeat(33)]) {
      expect(() => builderDataSuffix(BASE_SEPOLIA.chainId, { BASE_BUILDER_CODE: bad })).toThrow("BASE_BUILDER_CODE");
    }
  });
});
