# Running it locally

You need Node 22.12 or newer. The contract tests and the local chain also need [Foundry](https://getfoundry.sh).

```
git submodule update --init --recursive
cd app
npm ci --ignore-scripts
```

No step needs a key, a wallet or money.

## Look at it

| Command (in `app/`) | What you get |
|---|---|
| `npm run dev` | The site on port 5173, with practice mode |
| `npm run dev:local` | The site on port 5174 against real contracts on a private copy of BNB Chain. Run `forge build` first. One fund has met its goal, so you can release it. Another has missed: load the slip this prints on **My slips** to try the refund |
| `npm run build:vercel`, then `npm run serve:output` | The production build on port 4173, with its security headers |

## Check it

From the repository root:

| Command | What it checks | Time |
|---|---|---|
| `forge test --no-match-path "contracts/test/{invariant,fork}/*"` | 66 unit and fuzz tests | 6 s |
| `forge test --match-path "contracts/test/invariant/*"` | 8 invariants, in two runs of 20,480 random calls | 1.5 min |
| `forge test --match-path "contracts/test/fork/*"` | Both endings with real USDT. Set `BSC_RPC_URL` to a BNB Chain RPC first, or it is skipped | 10 s |
| `forge coverage --no-match-coverage "test\|script"` | Coverage of the three contracts | 1 min |

From `app/`:

| Command | What it checks | Time |
|---|---|---|
| `npm run typecheck` | Types across the site, relayer and scripts | 5 s |
| `npm test` | 253 tests: slips, signatures, Zcash addresses, quotes, relayer, practice mode, failed payments, cheating attempts, engravings, charts | 15 s |
| `npm run test:live` | Our quote requests against the live 1Click service. No money moves | 6 s |
| `npm run e2e` | 24 checks through both endings on a mainnet fork, with attacks. Run `forge build` first | 40 s |
| `npm run check:docs` | Every code link and test name in these documents | 1 s |

Times are from a Windows laptop on 22 Dec 2026, after the first compile.
