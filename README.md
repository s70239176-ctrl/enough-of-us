# Enough of Us: a fund that can refund you without knowing who you are

**Back a legal defence from shielded ZEC and stay off the donor list. If the goal is missed, your share comes back to a fresh shielded address.**

BNB Chain holds the money as USDT, in a fund that can only ever pay one payee, who signed its terms. The claim to your refund is a one-time key in your browser, not your name. Our first real $5 contribution cost $5.08 of ZEC and **its refund returned $4.69**.

> **Status, 31 Dec 2026:** [live on BNB Chain mainnet](https://bscscan.com/address/0x19df62F76038472cf186BC83a9D945f8c267225d), with [verified source](https://repo.sourcify.dev/56/0x19df62F76038472cf186BC83a9D945f8c267225d). [Shielded ZEC](https://zecblock.com/tx/723d560ccfb11e0a21e05a4f5df338bd8943ae352385ecdd1613476569dd3483) became [$5 in a fund](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71). The fund missed its goal and [gave it back](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a) as [shielded ZEC](https://zecblock.com/tx/58ccece4f04c4f4b31a1517f4c367c4a7ffd9cb0f1edd739cfde319bbd35f7dc). A second fund met its goal and [paid its payee](https://bscscan.com/tx/0x57fe2ed0fdbd5898c623095cbc71b4e254cbedf2e0a1fb1082da1b057476e814).

**[Open the site](https://enough-of-us.vercel.app)** · **Judges:** [three-minute route](docs/JUDGES.md) · [every claim and its proof](docs/CLAIMS.md) · [what we tried, dropped and got wrong](docs/DECISIONS.md)

Built for the **BNB Chain Privacy Hackathon** · Track: **Shielded Labs × NoirWallet, Bringing ZEC to BNB Chain**

![A practice fund. Its public statement lists every payment, and the Name column is blank.](docs/fund.png)

## Try it in 60 seconds (no wallet, no money)

1. Open **[enough-of-us.vercel.app](https://enough-of-us.vercel.app)** and press **Try it with practice money**. You'll see a tenants' legal fund at $35 of $60, and its statement of account with a blank Name column.
2. Press **Contribute**, pick an amount, and use the sample address. You'll see your return slip: the only claim to your money, held by you.
3. Save the slip and pay. Seconds later your contribution is counted. (Real ones took 3 to 4 minutes.) Or press a button under **Make something go wrong** and get your money back.
4. Back on the fund page, press **Fast-forward past the deadline**, then open **My slips** and take your money back.
5. On any fund page, press **Try all 7** under "Try to cheat this fund" and see what the contract's rules refuse.

Practice mode runs in your browser. The money is pretend; the slip's key and its refund signature are real. Run it yourself: [docs/LOCAL.md](docs/LOCAL.md).

## Who it's for

**People who hold ZEC and want to give without being listed.** In 2026 the Tor Project ran a crowdfunding round with 580 donors. To show its totals in public it [had to take unshielded ZEC](https://forum.zcashcommunity.com/t/grant-proposal-using-zcash-in-an-internet-freedom-crowdfunding-campaign/55538/10), though ZEC holders had asked to give shielded. Its organiser wrote: "It's clear people want this kind of privacy for donation campaigns." (We have no connection to the Tor Project.)

**Legal funds need it most.** Twenty tenants want a lawyer, but the first name on a donor list is the first one the landlord reads. A quarter of private renters in England said they [hadn't asked for repairs for fear of eviction](https://uk.news.yahoo.com/quarter-renters-not-ask-repairs-230100702.html) (YouGov for Shelter, 2023).

## Why ZEC and BNB Chain

- **ZEC** pays in without showing a wallet, and can be refunded at a fresh address that leads to nothing else. On BNB Chain, every payment shows the wallet it came from.
- **BNB Chain** holds the dollars to a payee, a goal and a deadline that nobody can change. Zcash has no contracts that could.

## What ZEC does

| ZEC and NoirWallet feature | What it does here | Code |
|---|---|---|
| NoirWallet Zcash Wallet Adapter | Pays the exact quoted amount, always from the shielded pool | [`fundingSource: 'shielded' })`](app/src/lib/zcashWallet.ts#L80) |
| NoirWallet history | Warns if your ZEC arrived in the last 24 hours, when timing could link you | [`export function latestRecentArrival`](app/src/lib/zcashWallet.ts#L52) |
| Unified addresses (ZIP-316) | Refuses transparent addresses, warns about mixed ones | [`export function checkReceiveAddress`](app/src/lib/zcash.ts#L374) |
| Payment requests (ZIP-321) | Lets any other Zcash wallet pay by QR code | [`export function paymentRequestUri`](app/src/lib/zcashWallet.ts#L24) |

NEAR Intents 1Click swaps both ways: [`export function contributionQuoteRequest`](app/src/lib/oneclick.ts#L171) and [`export function refundQuoteRequest`](app/src/lib/oneclick.ts#L199).

## What BNB Chain does

It enforces the promise. Each fund is its own `Pot` contract, with no owner and no upgrades.

- A fund exists only if its payee signed the exact terms: [`function createPot(`](contracts/src/PotFactory.sol#L86)
- Goal met: anyone can release, and only that payee is paid: [`function release()`](contracts/src/Pot.sol#L213)
- Goal missed: only the slip's signature moves its money, and only where it signed: [`function refund(`](contracts/src/Pot.sol#L232)
- Contributors never need BNB. A relayer pays the gas and can't redirect anything: [`async function relay(`](app/server/relay.ts#L54)

ZEC becomes USDT at work on BNB Chain, and the same contracts suit any group fund that must refund people it can't name.

## Judging criteria: where to look

| Criterion | Where to see it | Evidence |
|---|---|---|
| Functionality | Both endings, in practice mode | `npm run e2e`: 24 checks through both endings on a mainnet fork |
| Practical ZEC adoption | "What ZEC does" above | [Claims 1 to 8](docs/CLAIMS.md) |
| Value to BNB Chain | "Try to cheat this fund", on every fund page | [Contract tests](docs/SECURITY.md#what-we-prove) |
| User experience | The steps above | No account, no BNB, no wallet needed to try |
| Adoption potential | "Who it's for" | Demand in public, linked above. No outside users yet |

## Track requirements

- [x] Accessible demo and run instructions: [the site](https://enough-of-us.vercel.app) and [docs/LOCAL.md](docs/LOCAL.md)
- [x] Repository with setup and integration instructions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [x] The problem, the ZEC use case and its value to BNB Chain: above
- [x] A verifiable end-to-end flow on BNB Chain: [paid in](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71), [refunded](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a), [paid out](https://bscscan.com/tx/0x57fe2ed0fdbd5898c623095cbc71b4e254cbedf2e0a1fb1082da1b057476e814), all on the [Proof page](https://enough-of-us.vercel.app/#/proof)

## What this doesn't do

- **It doesn't hide everything.** Each amount and time is public. The swap service's public explorer shows the address your ZEC returns to, so every payment needs a fresh one; the page refuses any it knows you've used.
- **It counts money, not people.** One person can pay twice, and a payee can top up their own fund.
- **It can't replace a lost slip.** Lose it and you lose the refund.
- **It isn't audited,** only [self-reviewed](docs/REVIEW.md). Goals stop at $100.
- **Refunds cost a little, and follow the dollar.** The swaps cost 8% of our real $5; quotes say 4% of $10 and 3% of $25. If ZEC rises meanwhile, you get fewer back. Ours rose 18%.

Full list: [docs/SECURITY.md](docs/SECURITY.md).

## What's next

- Community contributors in two mainnet funds: one that meets its goal, one that misses.
- An outside audit before raising the $100 cap.
- Private routing for the swaps, so the explorer no longer shows return addresses.

---

## Deep dive

- [For judges: three minutes](docs/JUDGES.md)
- [Every claim and its proof](docs/CLAIMS.md)
- [What we tried, dropped and got wrong](docs/DECISIONS.md)
- [Architecture and design decisions](docs/ARCHITECTURE.md)
- [Security: what we prove, what we found, what's left](docs/SECURITY.md)
- [Our own review of the contracts](docs/REVIEW.md)
- [Deploying and recording a deployment](docs/DEPLOYMENTS.md)
- [Running every check locally](docs/LOCAL.md)
- [What it was like to build on NoirWallet, 1Click and BNB Chain](docs/DEV-EXPERIENCE.md)

MIT licensed.
