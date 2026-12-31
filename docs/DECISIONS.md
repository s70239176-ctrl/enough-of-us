# What we tried, dropped and got wrong

## Tried or planned, then dropped

| What | Why it went | Now |
|---|---|---|
| **A refund must match the amount owed exactly** | Slips are public after their first payment. Anyone could send one a speck of USDT and make its refund fail, for less than a cent a time | The contract pays exactly what the slip signed and leaves the speck behind |
| **OpenZeppelin's `SignatureChecker` for the payee** | It rejected the real signature of an account with attached code (EIP-7702), which BNB Chain wallets now create. Only a test on a copy of mainnet caught it | The account's own key is checked first |
| **Contributions of $1 or $2** | Swapping back costs about $0.20 whatever the amount, so $2 returned $1.79 | $5 is the smallest: $4.76 comes back |
| **Signing the refund in advance** | The swap back needs a price, and prices expire within about an hour | You come back after the deadline, and the slip signs then |
| **Reading a fund's history from event logs** | Public BNB Chain endpoints limit log queries, so the page could fail to show the one thing it must | The history is stored in the contract |
| **Showing how many people joined** | One person can pay twice | It counts contributions, and says so |
| **A 15-minute fund** | A payment takes about 8 minutes, so the page stops taking them 20 minutes before a deadline. That fund could never take one | One hour is the shortest the page offers |
| **A tag on our swaps for the swap service** | It would have marked every one of our payments in a public explorer | We send none |
| **Swaps hidden from the public explorer** | The service refused our price request without a partner key (27 Dec). A key can't be kept in a browser, so prices would have to pass through our server, which would then see Zcash addresses | Not built. Each refund needs a fresh address |
| **The first design** | It was too playful for something that holds a legal fund's money | Redrawn as the papers it stands in for: a statement of account, a signed deed and a slip |
| **"Fund a legal defence without joining a donor list" as the headline** | Hiding the giver is only half of it. Being able to refund them is the harder half | The refund comes first |

## Bugs we found in our own work

Each was found before anyone else used the site, and nobody lost money.

| Found | Bug | Fix |
|---|---|---|
| 22 Dec 2026 | A receipt could show someone else's contribution as yours | It follows your own slip |
| 22 Dec 2026 | A payment that landed after the deadline was still called "counted" | It says the payment was late, and that you can take it back |
| 22 Dec 2026 | Moving between practice and live on **Open a fund** crashed the page, or left the practice payee in the live form | Each mode starts with an empty form |
| 22 Dec 2026 | The relayer blamed the fund when its own network connection had failed | It says the relayer couldn't send it, and that the money is safe |
| 22 Dec 2026 | A fund that had paid out showed its deadline as the closing date | It shows the payout date |
| 22 Dec 2026 | A used slip still claimed to be worth a refund | It says it's used up, and how |
| 28 Dec 2026 | After a failed payment, the page still said "keep this page open" and offered no way to try again | It says where the ZEC went, and **Try again** uses the same slip |
| 28 Dec 2026 | **My slips** didn't refresh while money was moving, so a page reopened after a crash looked stuck | It follows the payment by itself |
| 28 Dec 2026 | If the page closed after a refund was signed but before it was sent, the slip said "Refund sent" | It believes the contract: money still in the fund is still yours to take |
| 28 Dec 2026 | Trying again threw away the failed swap's quote, which is what a dispute would need | Every quote is kept with its slip |
| 28 Dec 2026 | The site would show, and take payments for, a look-alike fund that our factory never made | It asks the factory first |
| 28 Dec 2026 | The site took payments even if the relayer had no gas to move them into the fund | It checks before giving out a payment address |
| 30 Dec 2026 | The site called older Sapling (`zs1`) addresses fine for refunds. Since this month's Zcash upgrade no swap can pay them, so the refund would have stopped with an unexplained error | It accepts only `u1` addresses the swap service can pay, and says what to use instead. A live test asks the service about each kind |
| 30 Dec 2026 | Our first real payment was cancelled by the wallet before it left. The page said "Waiting for your ZEC to arrive" for about 20 minutes and offered no way on | After five minutes it says the payment hasn't been seen, what to look for in the wallet, and offers to pay again with the same slip |
| 30 Dec 2026 | The site promised that any ZEC the swap didn't need would come back. About 5 cents of our payment didn't, because 1Click's fee to return it is higher | The page says small leftovers are kept |
| 31 Dec 2026 | The site never said that a refund follows the dollar. ZEC rose 18% between our first payment and its refund, so 0.0058 ZEC went in and 0.0045 came back | The page says so before you pay and before you take a refund |
| 31 Dec 2026 | The relayer would send any number of tiny refunds for one slip, paying gas for each | It refuses refunds under $1, as it already did contributions |
| 31 Dec 2026 | Anyone could bury a fund's statement under specks of USDT | Payments under $1 are left out, and counted in a note |
| 31 Dec 2026 | If someone else submitted the payee's signed terms first, the fund opened but the page said it had failed | It checks whether the fund exists |
| 31 Dec 2026 | Invisible characters could make a fund's title read backwards | They are removed |
| 31 Dec 2026 | Our security page said USDT's issuer can freeze it. The contract on BNB Chain has no way to | Corrected |

The last five came from [reviewing the contracts ourselves](REVIEW.md), the three before those from our own first payments with real ZEC, and the one before them from working out how to buy that ZEC. The two before those turned up while checking the site against the live contracts, and the four before those turned up while building "Make something go wrong", which is the reason to build such a thing.

A rule that came out of the same habit: "Try to cheat this fund" accepts only an error the contract itself names as a refusal. Network endpoints fail in ways that look like one, and showing those as proof would be false.

## Build log

| Date | What happened |
|---|---|
| 22 Dec 2026 | Idea chosen. Contracts, site, relayer and practice mode built. Both endings pass on a private copy of BNB Chain. Costs measured from live quotes. The design was redrawn twice |
| 27 Dec 2026 | First commits. The swap service refuses a hidden swap without a partner key |
| 28 Dec 2026 | Repository made public. "Try to cheat this fund" and "Release a payout yourself" added. The pitch now leads with the refund. "Make something go wrong" added, and four bugs it exposed fixed. Site online. Contracts deployed to BNB Chain mainnet and their source verified |
| 30 Dec 2026 | Address check updated for this month's Zcash upgrade. First real fund opened. The first real payment was cancelled by the wallet and never reached the chain. The second worked: shielded ZEC became $5 in a fund in about four minutes. We struggled to find where Noir Wallet makes a new address, so the page now says |
| 31 Dec 2026 | First real refund. The fund missed its goal, and the $5 went back as shielded ZEC about two minutes after we asked. Asked to cheat, the mainnet contract refused all six attempts |
| 31 Dec 2026 | First real payout. A second fund met its $5 goal and paid its payee 37 seconds after the money was counted |
| 31 Dec 2026 | [Our own review](REVIEW.md) of the contracts. No way found to take or lock a contribution. Four limits we hadn't disclosed are now written down, and five faults around the contracts are fixed |
