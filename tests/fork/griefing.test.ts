/**
 * Cheap griefing a stranger could try against other people's positions and markets: donating dust
 * to program-owned token accounts so exact-balance checks fail forever, and flagging recovery
 * (which pauses borrowing for the whole market) without proof that restoration is blocked.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { type Address, generateKeyPairSigner, type Instruction } from "@solana/kit";
import { getTransferInstruction } from "@solana-program/token";
import { buildClose, depositLiquidityIx, fetchMarket, fetchStrategy, forgeIx, pdas, recordRecoveryIx, SimulationError } from "@forge/txbuilder";
import { advance, bucketBelow, moveMarket, newUser, openPut, rpc, send, setup, sol, tokenAmount } from "../src/harness.js";

async function expectError(p: Promise<unknown>, name: string) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(SimulationError);
    expect((e as SimulationError).codeName).toBe(name);
    return;
  }
  throw new Error(`expected ${name}`);
}

type Wallet = Awaited<ReturnType<typeof newUser>>;
const donate = (from: Wallet, source: Address, destination: Address, amount = 1n) =>
  send(from.user, [getTransferInstruction({ source, destination, authority: from.user, amount })]);

describe("griefing resistance (fork)", () => {
  let user: Wallet;
  let stranger: Wallet;
  let nonce = 900n;

  beforeAll(async () => {
    await setup();
    await moveMarket(sol.scenarioPrice);
    user = await newUser();
    stranger = await newUser();
  });

  it("dust sent to a position's escrow and budget does not block its settlement", async () => {
    const strategy = await openPut(user, [bucketBelow(2)], nonce++, { fraction: 10n });
    await donate(stranger, stranger.usdc, await pdas.escrowQuote(strategy));
    await donate(stranger, stranger.wsol, await pdas.escrowBase(strategy));
    await donate(stranger, stranger.usdc, await pdas.budget(strategy), 3n);

    const plan = await buildClose(rpc, { caller: user.user, market: sol.market, strategy, userBase: user.wsol, userQuote: user.usdc });
    for (const tx of plan) await send(user.user, tx);
    const s = await fetchStrategy(rpc, strategy);
    expect(s.state).toBe("Closed");
    expect(s.payout_base).toBeGreaterThanOrEqual(1n); // the donated base atom goes to the owner
    expect(await tokenAmount(await pdas.escrowQuote(strategy))).toBe(0n); // escrow closed
  });

  it("dust sent to the market's staging accounts does not block LP deposits", async () => {
    const staged = await tokenAmount(await pdas.stagingQuote(sol.market));
    await donate(stranger, stranger.usdc, await pdas.stagingQuote(sol.market));
    await donate(stranger, stranger.wsol, await pdas.stagingBase(sol.market));
    const bucket = sol.buckets.find((b) => b.tickLower === bucketBelow(3))!.address;
    const lp = await newUser({ wsol: 50_000_000_000_000n, usdc: 5_000_000_000_000n });
    await send(lp.user, [await depositLiquidityIx({ rpc, lp: lp.user, market: sol.market, bucket, liquidity: 1_000_000_000n, lpBase: lp.wsol, lpQuote: lp.usdc })]);
    expect(await tokenAmount(await pdas.stagingQuote(sol.market))).toBe(staged + 1n); // the donation stays put
  });

  it("recovery cannot be flagged with a wrong reference account, or for a close that is merely slow", async () => {
    const strategy = await openPut(stranger, [bucketBelow(2)], nonce++, { fraction: 10n });
    await send(stranger.user, [forgeIx("begin_close", { caller: stranger.user, market: sol.market, strategy }, {}, [])]);

    // a junk account in place of the registered reference used to count as "reference unavailable"
    const ix = await recordRecoveryIx(rpc, sol.market, strategy, 0);
    const junk = (await generateKeyPairSigner()).address;
    const forged: Instruction = { ...ix, accounts: ix.accounts!.map((a, i) => (i === 4 ? { ...a, address: junk } : a)) };
    await expectError(send(stranger.user, [forged]), "ReferenceMismatch");

    // past the grace period, with a fresh reference and a funded escrow: restoration is possible
    // (and permissionless), so the market must not be paused
    const m = await fetchMarket(rpc, sol.market);
    await advance(m.params.pending_open_deadline_s + 5);
    await expectError(send(stranger.user, [await recordRecoveryIx(rpc, sol.market, strategy, 0)]), "RecoveryNotNeeded");
    expect((await fetchMarket(rpc, sol.market)).borrow_paused).toBe(false);

    const plan = await buildClose(rpc, { caller: stranger.user, market: sol.market, strategy, userBase: stranger.wsol, userQuote: stranger.usdc });
    for (const tx of plan) await send(stranger.user, tx);
    expect((await fetchStrategy(rpc, strategy)).state).toBe("Closed");
  });
});
