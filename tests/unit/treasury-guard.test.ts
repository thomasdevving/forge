/**
 * The treasury agent signs what FORGE's transaction builder returns only after decoding it. These tests
 * build real begin_open instructions with the builder's own encoder and check that the agent's guard
 * accepts exactly the certified open and refuses anything else.
 */
import { describe, expect, it } from "vitest";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type TransactionSigner,
} from "@solana/kit";
import { getTransferInstruction } from "@solana-program/token";
import { forgeIx, instructionDef } from "@forge/txbuilder";
import { checkOpenTransaction, type Expected, expectedOpen } from "../../agents/treasury/src/guard.js";

const HASH = "ab".repeat(32);
// SetComputeUnitLimit (tag 2, u32 units), built by hand to keep this package's dependencies as they are
const computeLimit = (units: number): Instruction => {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: address("ComputeBudget111111111111111111111111111111"), accounts: [], data };
};
const legs = [
  { kind: "BorrowQuote", tickLower: -18_944, liquidity: "123456789012" },
  { kind: "ProvideBase", tickLower: -17_920, liquidity: "98765" },
];
const certificate = {
  hash: HASH,
  premium_budget: 40,
  construction: {
    legs: [
      { kind: "borrow_put", tick_lower: -18_944, liquidity_onchain: 123456789012 },
      { kind: "provide_call", tick_lower: -17_920, liquidity_onchain: 98765 },
    ],
  },
};
const open = { market: "m", legs, premiumBudget: "35000000", certificateHash: HASH };

async function beginOpen(owner: TransactionSigner, over: Partial<{ legs: typeof legs; premium: bigint; hash: string }> = {}): Promise<Instruction> {
  const accounts: Record<string, unknown> = {};
  for (const a of instructionDef("begin_open").accounts) accounts[a.name] = a.name === "owner" ? owner : (await generateKeyPairSigner()).address;
  return forgeIx("begin_open", accounts as never, {
    args: {
      nonce: 7n,
      legs: (over.legs ?? legs).map((l) => ({ kind_tag: { BorrowQuote: 0, BorrowBase: 1, ProvideQuote: 2, ProvideBase: 3 }[l.kind], tick_lower: l.tickLower, liquidity: BigInt(l.liquidity), extra_buffer: 0n })),
      premium_budget: over.premium ?? 35_000_000n,
      expiry: 0n,
      open_reference_x64: 1n << 64n,
      open_tolerance_bps: 50,
      swap_slippage_bps: 50,
      certificate_hash: Uint8Array.from(Buffer.from(over.hash ?? HASH, "hex")),
    },
  });
}

function wire(payer: TransactionSigner, ixs: Instruction[]) {
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(payer.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: address("11111111111111111111111111111111") as never, lastValidBlockHeight: 1n }, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  return getBase64EncodedWireTransaction(compileTransaction(msg));
}

describe("treasury agent: check before signing", () => {
  const expected = (owner: string): Expected =>
    expectedOpen({ owner, open, certificate, certificateHash: HASH, policyPremiumUsd: 40, quoteDecimals: 6 });

  it("accepts FORGE's open of exactly the certified legs", async () => {
    const owner = await generateKeyPairSigner();
    const tx = wire(owner, [computeLimit(1_000_000), await beginOpen(owner)]);
    expect(checkOpenTransaction(tx, expected(owner.address))).toEqual({ beginOpen: true });
  });

  it("refuses an open request that differs from the certificate or exceeds the policy", async () => {
    const owner = (await generateKeyPairSigner()).address;
    const base = { owner, certificate, certificateHash: HASH, policyPremiumUsd: 40, quoteDecimals: 6 };
    expect(() => expectedOpen({ ...base, open: { ...open, certificateHash: "cd".repeat(32) } })).toThrow(/different certificate/);
    expect(() => expectedOpen({ ...base, open: { ...open, legs: [legs[0]!] } })).toThrow(/legs/);
    expect(() => expectedOpen({ ...base, open: { ...open, premiumBudget: "41000000" } })).toThrow(/policy/);
    expect(() => expectedOpen({ ...base, policyPremiumUsd: 100, open: { ...open, premiumBudget: "41000000" } })).toThrow(/certified/);
  });

  it("refuses built transactions that open something else, pay more, or do anything extra", async () => {
    const owner = await generateKeyPairSigner();
    const e = expected(owner.address);
    const other = [{ ...legs[0]!, liquidity: "123456789013" }, legs[1]!];
    await expect(async () => checkOpenTransaction(wire(owner, [await beginOpen(owner, { legs: other })]), e)).rejects.toThrow(/different legs/);
    await expect(async () => checkOpenTransaction(wire(owner, [await beginOpen(owner, { premium: 35_000_001n })]), e)).rejects.toThrow(/premium/);
    await expect(async () => checkOpenTransaction(wire(owner, [await beginOpen(owner, { hash: "cd".repeat(32) })]), e)).rejects.toThrow(/certificate hash/);
    const thief = await generateKeyPairSigner();
    const drain = getTransferInstruction({ source: thief.address, destination: thief.address, authority: owner, amount: 1n });
    await expect(async () => checkOpenTransaction(wire(owner, [await beginOpen(owner), drain]), e)).rejects.toThrow(/not FORGE/);
    const cosigner = await generateKeyPairSigner();
    await expect(async () => checkOpenTransaction(wire(owner, [await beginOpen(cosigner)]), e)).rejects.toThrow(/signers|owner/);
  });
});
