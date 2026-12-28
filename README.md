# Enough of Us: fund a lawyer without a donor list

**Contribute to a legal defence without joining a public donor list; if the goal is missed, everyone's refunded.**

You pay from shielded ZEC. The money is held as USDT on BNB Chain in a fund that can only ever pay one payee, who signed its terms. If the goal is missed, a one-time key in your browser sends your share back to a fresh shielded address. In live quotes on 22 Dec 2026, a $5 contribution cost $5.07 of ZEC and **its refund returned $4.76**.

> **Status, 22 Dec 2026:** built and tested against real USDT on a fork of BNB Chain mainnet. Not deployed to mainnet yet, so there are no live transactions to show.

Built for the **BNB Chain Privacy Hackathon** · Track: **Shielded Labs × NoirWallet, Bringing ZEC to BNB Chain**

![A practice fund. Its public statement lists every payment, and the Name column is blank.](docs/fund.png)

## Try it in 60 seconds (no wallet, no money)

You need Node 22.12 or newer.

```
cd app
npm ci --ignore-scripts
npm run dev
```

1. Open `http://localhost:5173` and press **Try it with practice money**. You'll see a tenants' legal fund at $35 of $60, and its statement of account with a blank Name column.
2. Press **Contribute**, pick an amount, and use the sample address. You'll see your return slip: the only claim to your money, held by you.
3. Save the slip and pay. Seconds later your contribution is counted. (A real swap takes about 8 minutes.)
4. Back on the fund page, press **Fast-forward past the deadline**, then open **My slips** and take your money back.

Practice mode runs in your browser. The money is pretend; the slip's key and its refund signature are real.

## Who it's for

Twenty tenants want a lawyer, and everyone waits for someone else to go first, because the first name on the list is the one the landlord sees. A quarter of private renters in England said they [hadn't asked for repairs for fear of eviction](https://uk.news.yahoo.com/quarter-renters-not-ask-repairs-230100702.html) (YouGov for Shelter, 2023).

Our first users are people who already hold ZEC and would back a cause, but not publicly.

## Why ZEC

- **Paying in.** Pay from an ordinary wallet and your address is on the fund's record forever. Shielded ZEC has no address to show.
- **Getting it back.** An anonymous payment normally can't be refunded, because nobody knows who to send it to. Here the return slip, not a name, is the claim, and the refund arrives as shielded ZEC.

| ZEC and NoirWallet feature | What it does here | Code |
|---|---|---|
| NoirWallet Zcash Wallet Adapter | Pays the exact quoted amount, always from the shielded pool | [`fundingSource: 'shielded' })`](app/src/lib/zcashWallet.ts#L80) |
| NoirWallet history | Warns if your ZEC arrived in the last 24 hours, when timing could link you | [`export function latestRecentArrival`](app/src/lib/zcashWallet.ts#L52) |
| Unified addresses (ZIP-316) | Refuses transparent addresses, warns about mixed ones | [`export function checkReceiveAddress`](app/src/lib/zcash.ts#L355) |
| Payment requests (ZIP-321) | Lets any other Zcash wallet pay by QR code | [`export function paymentRequestUri`](app/src/lib/zcashWallet.ts#L24) |

NEAR Intents 1Click does the swaps, both ways: [`export function contributionQuoteRequest`](app/src/lib/oneclick.ts#L171) and [`export function refundQuoteRequest`](app/src/lib/oneclick.ts#L199).

## What BNB Chain does

BNB Chain holds the money and enforces the promise. Each fund is its own `Pot` contract, with no owner and no upgrades.

- A fund exists only if its payee signed the exact terms: [`function createPot(`](contracts/src/PotFactory.sol#L86)
- Goal met: anyone can release, and only that payee is paid: [`function release()`](contracts/src/Pot.sol#L213)
- Goal missed: only the slip's signature moves its money, and only where it signed: [`function refund(`](contracts/src/Pot.sol#L232)
- Contributors never need BNB. A relayer pays the gas and can't redirect anything: [`async function relay(`](app/server/relay.ts#L54)

Money held in ZEC becomes USDT at work on BNB Chain, and the same contracts suit any small group fund that must be able to refund people it can't name.

## Judging criteria: where to look

| Criterion | Where to see it | Evidence |
|---|---|---|
| Functionality | Both endings, in practice mode | `npm run e2e`: 24 checks through both endings on a mainnet fork |
| Practical ZEC adoption | "Why ZEC" above | [Claims 1 to 8](docs/CLAIMS.md) |
| Value to BNB Chain | The fund page and its ledger | [Contract tests](docs/SECURITY.md#what-we-prove) |
| User experience | The steps above | No account, no BNB, no wallet needed to try |
| Adoption potential | "Who it's for" | No outside users yet |

## Track requirements

- [x] Accessible demo or reproducible run instructions: above, and [docs/LOCAL.md](docs/LOCAL.md)
- [x] Repository with setup and integration instructions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [x] The problem, the ZEC use case and its value to BNB Chain: above
- [ ] A verifiable end-to-end flow on BNB Chain, with transaction hashes: after deployment

## What this doesn't do

- **It doesn't hide everything.** Each amount and time is public. The swap service's public explorer shows the address your ZEC returns to, so every payment needs a fresh one; the page says so and refuses to reuse one it knows about.
- **It counts money, not people.** One person can pay twice.
- **It can't replace a lost slip.** Lose the slip and you lose the refund.
- **It isn't audited.** Funds are capped at $100.
- **Refunds cost a little.** The two swaps together cost about 6% of a $5 contribution, 4% of $10 and 3% of $25 (live quotes, 22 Dec 2026).

The full list, and what each party can see, is in [docs/SECURITY.md](docs/SECURITY.md).

## What's next

- Run the first two funds on mainnet with community contributors: one that meets its goal, one that misses.
- An outside audit before raising the $100 cap.
- Private routing for the swaps, so the explorer no longer shows return addresses.

---

## Deep dive

- [Every claim and its proof](docs/CLAIMS.md)
- [Architecture and design decisions](docs/ARCHITECTURE.md)
- [Security: what we prove, what we found, what's left](docs/SECURITY.md)
- [Deploying and recording a deployment](docs/DEPLOYMENTS.md)
- [Running every check locally](docs/LOCAL.md)
- [What it was like to build on NoirWallet, 1Click and BNB Chain](docs/DEV-EXPERIENCE.md)

MIT licensed.
