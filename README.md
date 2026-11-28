# FORGE

**Draw a payoff. Compile it into liquidity. Execute it on Solana. Verify the outcome.**

Most Solana tokens trade on Orca but have no options market. FORGE lets you trade option-like payoffs
on them anyway. You draw the payoff you want at close (a protective put, a collar, a spread, any
shape) and set how much you are willing to pay. FORGE then builds that payoff out of the token's own
Orca Whirlpool liquidity: it borrows out-of-range concentrated-liquidity ranges from LPs, escrows what
they release, and settles from real token balances. LPs earn a premium on top of their Orca fees for
lending their ranges.

| | |
|---|---|
| Live app | **https://forge-agr18.vercel.app** (runs on a Surfpool mainnet fork with test funds; see below) |
| Demo video (< 3 min) | [youtu.be/F1YcnoS86VI](https://youtu.be/F1YcnoS86VI) |
| Program | Anchor 1.2.2, Rust, [`programs/forge`](programs/forge) |
| Program ID | `8RQGTBgTpbvxZ9BFHpFthHRw5JkaHiUpfrMmjfUv3NN5` (same ID on the fork and on devnet) |

![Studio](app/public/shots/studio-compiled.jpg)

## How it works

An Orca concentrated-liquidity range below the current price holds only the quote token (USDC). If
FORGE borrows that range, it locks the USDC the range releases and owes the same liquidity back
later. If the price falls through the range, restoring the liquidity costs less than what was
locked, and the difference is paid to you: that is a put. Above the price, with the token itself
locked, the same mechanism is a call. Combining such ranges, borrowed or provided by you, reproduces
almost any payoff you can draw.

1. **Draw** a payoff in the Studio, or describe a hedge in words to the Architect (Claude).
2. **Compile.** A minimax MILP (HiGHS) picks the ranges to borrow or provide so the result matches
   your line as closely as possible within your budget.
3. **Verify.** An independent verifier computes the exact worst-case gap between your line and what
   was built and issues a certificate. Its hash is stored in your on-chain position.
4. **Open.** Every transaction is simulated before you sign. The program borrows liquidity from LP
   buckets through Orca CPIs and escrows the released tokens.
5. **Close.** The borrowed liquidity goes back to Orca, LPs are paid premium from your budget, and
   you are paid out from real balances. A keeper closes at expiry or when your budget runs low.

| Part | Where |
|---|---|
| On-chain program: buckets, LP deposits, strategy open/close, Orca CPIs, Pyth checks, premium accrual | [`programs/forge`](programs/forge) |
| Compiler (MILP) and independent verifier | [`compiler`](compiler), [`verifier`](verifier), [`services/compiler-api`](services/compiler-api) |
| Exact Orca and premium math (bit-for-bit port of the program) | [`math`](math) |
| Transaction builder, indexer, AI Architect | [`services`](services) |
| Web app (Studio, Positions, Earn, Proof) | [`app`](app) |
| x402 pay-per-request API and an example AI treasury agent | [`fork/src/x402.ts`](fork/src/x402.ts), [`agents/treasury`](agents/treasury) |
| Fork tooling, keeper, RPC proxy | [`fork`](fork) |

More detail: [overview](docs/overview.md) · [math](docs/math.md) · [certificates](docs/certificates.md) ·
[liquidity and LPs](docs/liquidity.md) · [Orca integration](docs/orca-integration.md) ·
[Solana stack](docs/solana-stack.md) · [agents and x402](docs/agents.md) · [deployment](docs/deployment.md)

## Where it runs

| Network | Status | Addresses |
|---|---|---|
| Surfpool mainnet fork (the live app) | Program, five markets (SOL, JUP, BONK, KMNO, JLP against USDC), LP buckets, keeper | Program `8RQGTBgTpbvxZ9BFHpFthHRw5JkaHiUpfrMmjfUv3NN5`. Every deploy is a fresh fork, so market addresses change; the current ones are at [`/indexer/markets`](https://forge-backend-production-54df0521.up.railway.app/indexer/markets). |
| Devnet | Program deployed and config initialized. No markets are registered there (see below). | Program [`8RQGTBgTpbvxZ9BFHpFthHRw5JkaHiUpfrMmjfUv3NN5`](https://explorer.solana.com/address/8RQGTBgTpbvxZ9BFHpFthHRw5JkaHiUpfrMmjfUv3NN5?cluster=devnet), program data `Duy9iiJcYuSJwxht8zf4eaMRJUWb1KB5fEfsHPfKPfvr`, config PDA [`5nTSLJZNDu7CTRSiqEETBa67fwAm1YyKzFw3NLtjHXcq`](https://explorer.solana.com/address/5nTSLJZNDu7CTRSiqEETBa67fwAm1YyKzFw3NLtjHXcq?cluster=devnet), admin `DmY8XJd4NWhJPYoH1UzGzcE1TiNxMM7u97jZDBiQnuBW` |

**Why a mainnet fork?** FORGE borrows real Orca liquidity and prices against Pyth. Devnet has neither
deep Orca pools nor live Pyth prices for most tokens, so the live demo runs on a
[Surfpool](https://github.com/txtx/surfpool) fork of mainnet: Orca's and Pyth's real programs and
accounts, with all writes kept local. No real funds are ever used.

## Trust assumptions (read before relying on anything)

- **Hackathon software, not audited.** Do not use it with real funds.
- **Reference prices.** The live fork markets price against Pyth (`PythPair`: two fully verified
  `PriceUpdateV2` accounts, with staleness and confidence checks), using mainnet's Pyth accounts as the
  fork serves them. The program also supports a `ForkScenario` reference: a price published by a team
  key, used for scripted demo scenarios and meant for devnet, where most tokens have no live Pyth feed. That
  price is trusted, not verified. The Studio shows which kind a market uses ("Pyth" or "scenario").
- **Admin keys.** The program upgrade authority and a separate market admin can register markets,
  change parameters for new positions, and pause opens or borrowing. They cannot move user escrow.
- **Hosted services are conveniences.** The compiler, indexer and transaction builder run on Railway.
  Every transaction is simulated and shown before you sign, and the certificate can be re-verified by
  anyone at `/proof`.

## Quickstart

### Try it (no install)

Open **https://forge-agr18.vercel.app/studio**, choose **Connect → Demo wallet with test funds**,
pick a preset, press **Compile**, then **Open**. Your position appears under Positions; Earn shows
the LP side.

### Run it locally

Prerequisites: Node 22 and pnpm 12, [uv](https://docs.astral.sh/uv/) (Python 3.12), and
[Surfpool 1.8.0](https://github.com/txtx/surfpool/releases/tag/v1.8.0). Rust 1.89, Solana CLI 4.4.1
and Anchor 1.2.2 are only needed to rebuild the program; a built binary is committed at
`deploy/railway/forge.so`.

```bash
pnpm install
uv sync --all-extras
pnpm --dir fork exec tsx scripts/keys.ts      # creates fork-only keys in ~/.config/solana (skips existing ones)
```

Then, each in its own terminal:

```bash
./fork/start.sh                                # 1. the mainnet fork on :8899
```

```bash
# 2. install the committed program and register SOL/USDC and JUP/USDC (wait for the fork first)
FORGE_INSTALL_MODE=cheatcode FORGE_PROGRAM_SO="$PWD/deploy/railway/forge.so" pnpm --filter @forge/fork bootstrap
```

```bash
./fork/dev-stack.sh                            # 3. compiler, indexer, txbuilder, RPC proxy, faucet, keeper, agent
```

```bash
pnpm --filter @forge/app dev                   # 4. the app on http://localhost:3000
```

The Architect (AI hedging assistant) needs `ANTHROPIC_API_KEY` in the environment of step 3;
everything else works without it.

### Rebuild and test

```bash
anchor build                                   # program -> target/deploy/forge.so
cargo test -p forge --lib                      # program unit tests
uv run pytest                                  # math, compiler, verifier, API
pnpm -r typecheck && pnpm -r test              # TypeScript
pnpm --filter @forge/tests test:fork           # end-to-end tests against a bootstrapped local fork
```

## License

MIT
