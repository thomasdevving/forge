/**
 * What the treasury agent checks before it signs anything FORGE's transaction builder returns.
 *
 * The agent approves a hedge by its certificate and policy checks, but the transactions come from a
 * service it does not control. So it never signs on trust: the open request must describe the certified
 * construction within the policy's budget, and each built transaction is decoded and must do exactly
 * that, invoking nothing but FORGE and the compute-budget program and needing no other signer.
 */
import { createHash } from "node:crypto";
import { getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";

export const FORGE_PROGRAM_ID = process.env.FORGE_PROGRAM_ID ?? "8RQGTBgTpbvxZ9BFHpFthHRw5JkaHiUpfrMmjfUv3NN5";
const COMPUTE_BUDGET_ID = "ComputeBudget111111111111111111111111111111";
const KIND_TAG: Record<string, number> = { BorrowQuote: 0, BorrowBase: 1, ProvideQuote: 2, ProvideBase: 3 };
const CERT_KIND: Record<string, string> = { borrow_put: "BorrowQuote", borrow_call: "BorrowBase", provide_put: "ProvideQuote", provide_call: "ProvideBase" };
const BEGIN_OPEN = createHash("sha256").update("global:begin_open").digest().subarray(0, 8);

export type OpenLeg = { kind: string; tickLower: number; liquidity: string };
export type Expected = { owner: string; legs: OpenLeg[]; maxPremiumAtoms: bigint; certificateHash: string };

type Certificate = { hash: string; premium_budget: number; market?: { whirlpool?: string }; construction: { legs: { kind: string; tick_lower: number; liquidity_onchain: number }[] } };
type OpenRequest = { market?: string; legs: OpenLeg[]; premiumBudget: string; certificateHash: string };

/** Check the open request against the verified certificate and the policy. Returns what every built transaction must match. */
export function expectedOpen(p: {
  owner: string;
  open: OpenRequest;
  certificate: Certificate;
  certificateHash: string;
  policyPremiumUsd: number;
  quoteDecimals: number;
}): Expected {
  const { open, certificate: c } = p;
  if (c.hash !== p.certificateHash) throw new Error("the stored certificate is not the one that was verified");
  if (open.certificateHash !== p.certificateHash) throw new Error("the open request names a different certificate");
  const certified = c.construction.legs.map((l) => ({ kind: CERT_KIND[l.kind] ?? `?${l.kind}`, tickLower: l.tick_lower, liquidity: String(Math.round(l.liquidity_onchain)) }));
  if (JSON.stringify(certified) !== JSON.stringify(open.legs.map((l) => ({ kind: l.kind, tickLower: l.tickLower, liquidity: String(l.liquidity) })))) {
    throw new Error("the open request's legs are not the certified construction");
  }
  const scale = 10 ** p.quoteDecimals;
  const premium = BigInt(open.premiumBudget);
  const policyCap = BigInt(Math.floor(p.policyPremiumUsd * scale));
  const certCap = BigInt(Math.round(c.premium_budget * scale));
  if (premium > policyCap) throw new Error(`premium budget ${premium} atoms exceeds the policy's ${policyCap}`);
  if (premium > certCap) throw new Error(`premium budget ${premium} atoms exceeds the certified ${certCap}`);
  return { owner: p.owner, legs: certified, maxPremiumAtoms: premium, certificateHash: p.certificateHash };
}

/** Decode a base64 wire transaction from the builder and refuse anything other than the expected open. */
export function checkOpenTransaction(base64: string, e: Expected): { beginOpen: boolean } {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(base64));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const keys = msg.staticAccounts.map(String);
  if (keys[0] !== e.owner) throw new Error("the transaction's fee payer is not the treasury");
  if (msg.header.numSignerAccounts !== 1) throw new Error(`the transaction needs ${msg.header.numSignerAccounts} signers; only the treasury should sign`);
  let beginOpen = false;
  for (const ix of msg.instructions) {
    const program = keys[ix.programAddressIndex];
    if (program === COMPUTE_BUDGET_ID) continue;
    if (program !== FORGE_PROGRAM_ID) throw new Error(`the transaction invokes ${program}, which is not FORGE`);
    const data = Uint8Array.from(ix.data ?? []);
    if (!Buffer.from(data.subarray(0, 8)).equals(BEGIN_OPEN)) continue;
    const owner = keys[ix.accountIndices?.[0] ?? -1];
    if (owner !== e.owner) throw new Error("begin_open names a different owner");
    checkBeginOpenArgs(data, e);
    beginOpen = true;
  }
  return { beginOpen };
}

/** begin_open args (Borsh): nonce u64, legs vec<{kind u8, tick_lower i32, liquidity u128, extra_buffer u64}>, premium_budget u64, expiry i64, open_reference_x64 u128, open_tolerance_bps u16, swap_slippage_bps u16, certificate_hash [u8; 32]. */
export function checkBeginOpenArgs(data: Uint8Array, e: Expected) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 16; // discriminator + nonce
  const n = v.getUint32(o, true);
  o += 4;
  if (data.length !== 16 + 4 + 29 * n + 8 + 8 + 16 + 2 + 2 + 32) throw new Error("begin_open has an unexpected layout");
  const legs: OpenLeg[] = [];
  for (let i = 0; i < n; i++) {
    const tag = data[o]!;
    const tickLower = v.getInt32(o + 1, true);
    const liquidity = v.getBigUint64(o + 5, true) + (v.getBigUint64(o + 13, true) << 64n);
    legs.push({ kind: Object.keys(KIND_TAG).find((k) => KIND_TAG[k] === tag) ?? `?${tag}`, tickLower, liquidity: String(liquidity) });
    o += 29;
  }
  const premium = v.getBigUint64(o, true);
  const hash = Buffer.from(data.subarray(data.length - 32)).toString("hex");
  if (JSON.stringify(legs) !== JSON.stringify(e.legs)) throw new Error("begin_open opens different legs than the certificate");
  if (premium > e.maxPremiumAtoms) throw new Error("begin_open locks a larger premium budget than approved");
  if (hash !== e.certificateHash) throw new Error("begin_open records a different certificate hash");
}
