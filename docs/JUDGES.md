# For judges: three minutes

Enough of Us is a fund that can refund you without knowing who you are. You pay from shielded ZEC, BNB Chain holds the money for one signed payee, and if the goal is missed your share comes back to a fresh shielded address.

> **30 Dec 2026: the contracts are on BNB Chain mainnet. The first real contribution arrived today: [shielded ZEC](https://zecblock.com/tx/723d560ccfb11e0a21e05a4f5df338bd8943ae352385ecdd1613476569dd3483) became [$5 in a demo fund](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71). Its refund is due on 31 Dec.** Check the [address](https://bscscan.com/address/0x19df62F76038472cf186BC83a9D945f8c267225d) and the [verified source](https://repo.sourcify.dev/56/0x19df62F76038472cf186BC83a9D945f8c267225d). This route uses practice money. Real payments are listed on the site's Proof page.

## The route (no wallet, no money)

Open **[enough-of-us.vercel.app](https://enough-of-us.vercel.app)**. It runs in your browser: nothing to install.

| Minute | Do this | What you'll see |
|---|---|---|
| 0 | Press **Try it with practice money**, then **Contribute**. Pick $5, use the sample address, save your return slip and pay | Your $5 is counted. The new line in the statement has no name |
| 1 | On the fund page, press **Fast-forward past the deadline**. Open **My slips**, press **Get my money back**, use the second sample address, then **Sign and send my refund** | Your slip is refunded, signed by a key that exists only in your browser |
| 2 | Back on the fund page, press **Try all 7** under "Try to cheat this fund" | Six cheats refused, each with the contract's own error, and one honest request accepted |
| 3 | On the home page, press **Release it to the payee** beside the street traders' fund | It pays the one payee who signed. You needed no permission |

**Another minute?** Contribute again, to the night-shift workers' fund, and at the payment step use **Make something go wrong**. You can make the swap fail, close the page after paying, or pay too late. The refund form has one too. Each time, the page tells you where your money is and how to get it.

![Practice mode's answers to seven requests: six cheats refused, one honest request accepted.](cheat.png)

## Now ask the real contracts

Practice mode checks a copy of the contract's rules in your browser. This puts the same questions to the contracts themselves, on a private copy of BNB Chain with the real USDT contract. You need Node 22.12 or newer and [Foundry](https://getfoundry.sh).

```
git submodule update --init --recursive
forge build
cd app
npm ci --ignore-scripts
npm run dev:local
```

Open `http://localhost:5174`. One fund is open, one has met its goal and can be released from the **Proof** page, and one has missed. Only the swap service is a stand-in. `npm run e2e` runs the same things as 24 automatic checks in about a minute.

## The five criteria

| Criterion | What to look at | What proves it | What's missing |
|---|---|---|---|
| **Functionality** | Both endings, in the route above | `npm run e2e`; [59 unit and fuzz tests, 5 invariants](SECURITY.md#what-we-prove) | A real refund and a real payout on mainnet |
| **Practical ZEC adoption** | Contributing from the shielded pool, and refunds that return to it | [Claims 1 to 8](CLAIMS.md), including live quotes from the swap service, and [a real shielded payment](https://zecblock.com/tx/723d560ccfb11e0a21e05a4f5df338bd8943ae352385ecdd1613476569dd3483) | A real refund to a shielded address |
| **Value to BNB Chain** | "Try to cheat this fund": a promise only a contract can keep | [Claims 9 to 21](CLAIMS.md) | A mainnet fund that pays its payee |
| **User experience** | No account, no BNB and no wallet to try it. Contributors need only a Zcash wallet | Every failure in "Make something go wrong" ends with the money accounted for. Clicked through at four screen sizes | A timed run by someone outside the project |
| **Adoption potential** | People who hold ZEC [asked to give shielded](https://forum.zcashcommunity.com/t/grant-proposal-using-zcash-in-an-internet-freedom-crowdfunding-campaign/55538/10) to a round with 580 donors, which couldn't offer it | The organiser's own post. We have no connection to the Tor Project | Outside users |

## What each chain does

- **ZEC** pays in without showing a wallet, and can be refunded at a fresh address that leads to nothing else.
- **BNB Chain** holds the dollars to a payee, a goal and a deadline that nobody can change.

## The weakest points

- **The swap explorer is public.** It shows the Zcash address each refund goes to, so every refund needs a fresh one. [What each onlooker can see](SECURITY.md#what-stays-private-and-what-doesnt)
- **The swap service holds the money for a few minutes** each way, and could take it.
- **The contracts aren't audited,** so no fund can ask for more than $100.
- **A lost slip is a lost refund.**

More: [every claim and its proof](CLAIMS.md) · [what we tried, dropped and got wrong](DECISIONS.md) · [architecture](ARCHITECTURE.md)
