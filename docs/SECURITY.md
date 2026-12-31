# Security and privacy

The contracts are **unaudited**. Nobody outside the project has reviewed them; [our own review](REVIEW.md) of 31 December 2026 lists what we checked and found. Goals are capped at $100 in the factory itself ([`MAX_GOAL`](../contracts/src/PotFactory.sol#L44)), and nobody can raise the cap: there is no owner, no admin and no upgrade path.

## Who you trust, and for what

| Party | Could it take or redirect money? | What it can do |
|---|---|---|
| Whoever submits a fund | No | Nothing: the payee's signature fixes every term |
| The payee | Only the fund they signed, and only once its goal is met | Spend the money badly. The contract can't judge a cause |
| Our relayer | No | Refuse to help. Anyone can then call the fund directly |
| Our website | A malicious copy could | Show a wrong address or steal a slip. The site is static and open source, and calls only the services listed below |
| 1Click (NEAR Intents) | **Yes, during a swap** | It holds the money for the minutes a swap takes, in each direction |
| Whoever holds your slip | Yes, your refund | Take it. Keep the slip private |

## What we prove

Coverage of `contracts/src` is 100% of lines, statements, branches and functions. Coverage only shows that code ran, so these are the properties the tests assert:

| Property | Proof |
|---|---|
| Money is never created or lost, over random histories | `invariant_conservation`, `testFuzz_moneyIsNeverCreatedOrLost` |
| The fund always holds what it owes | `invariant_solvent` |
| The payee gets everything raised or nothing | `invariant_payeeGetsAllOrNothing` |
| A failed fund can't pay out, and a paid fund met its goal | `invariant_outcomesAreExclusive` |
| The public ledger adds up to the accounting | `invariant_ledgerMatchesAccounting` |
| A fund can't exist without the payee's signature on its exact terms | `test_createPot_rejectsSignatureFromSomeoneElse`, `test_createPot_rejectsAnyChangedTerm` |
| The relayer can't redirect a refund | `test_refund_relayerCannotRedirectTheMoney` |
| A refund signature works once, on one fund, before it expires | `test_refund_signatureCannotBeReplayed_evenAfterMoneyReturns`, `test_refund_signatureForOnePotIsUselessOnAnother`, `test_refund_expiredSignatureIsVoid` |
| A refund can't exceed what the slip is owed | `test_refund_neverMoreThanTheSlipIsOwed` |
| Money that arrives late never goes to the payee | `test_release_neverPaysOutLateMoney` |
| Mixing honest use with attacks, across two funds, never works and never changes what a slip is owed | `invariant_everyAttackFails`, `invariant_eachSlipIsOwedItsOwnMoney` |
| A token that calls back mid-payment gets nowhere | `test_reentry_aSweepInsideASweepFails`, `test_reentry_aSweepInsideARefundFails` |
| It works with the real USDT contract | `test_fork_goalMet_payeeIsPaidInRealUsdt`, `test_fork_goalMissed_slipRefundsToItsSignedDestination` |

The two invariant runs make 20,480 random calls each. The end-to-end run repeats the attacks through the real relayer code on a mainnet fork.

## Problems we found in our own work

**Upgraded accounts couldn't sign (fixed).** BNB Chain wallets can attach code to an ordinary account (EIP-7702). OpenZeppelin's `SignatureChecker` sends any account with code down the contract-wallet path, so it rejected the genuine signature of such a payee. Our mainnet-fork test caught it. The factory now checks the account's own key first: [`function _isPayeeSignature`](../contracts/src/PotFactory.sol#L146), `test_createPot_acceptsAnAccountWithDelegatedCode`.

**Dust could block a refund (fixed).** A refund once had to match the amount owed exactly. Slip addresses are public after their first contribution, so anyone could send a slip a speck of USDT just before its refund landed, change the amount owed and make the refund fail, for less than a cent a time. The contract now pays exactly the signed amount and leaves any dust behind: [`if (amount > owed)`](../contracts/src/Pot.sol#L246), `test_refund_dustCannotBlockASignedRefund`. The page had the same weakness and now ignores amounts under $1: [`export const DUST`](../app/src/lib/constants.ts#L33).

**The site trusted any address in a link (fixed).** Anyone could deploy a contract that answers like one of our funds and share a link to it on our own site. The page would have shown it as real, and the contract's author could have taken whatever was paid. The site now asks our factory before it shows a fund, and again before it gives out a payment address: [`if (!ours) throw`](../app/src/backend/chain.ts#L128). We found this on the day the contracts went live, before any fund had opened.

**One dollar could waste the relayer's gas (fixed).** It refused to move contributions under $1, but sent refunds of any size, and a slip may be refunded in as many parts as it likes. It now refuses those too: [`action.amount < minAmount`](../app/server/relay.ts#L66). This and four smaller faults came from [our own review](REVIEW.md).

## The relayer

It exists so contributors never need BNB. It holds a little BNB for gas and nothing else.

- It serves only funds made by our factory, and the site shows no others: [`chain.isPot(`](../app/server/relay.ts#L67)
- It simulates every request first and refuses anything that would fail: [`await chain.simulate(action)`](../app/server/relay.ts#L74)
- It refuses to spend gas on amounts under $1, and stops if gas prices spike: [`gasPrice > config.maxGasPriceWei`](../app/server/chain.ts#L92)
- Its log has the action, the outcome and the public transaction hash, and never an error message that might quote a request: [`Only the error's type is logged`](../app/server/relay.ts#L97)

**Known limits.** It sees your internet address together with your slip's address. Someone willing to cycle real money through a fund could use up its gas balance. In both cases you can call the fund yourself instead: every action is open to anyone.

## What stays private, and what doesn't

| Who | Can see | Can't see |
|---|---|---|
| Anyone on BNB Chain | Each amount, its time, and the one-time key it was credited to | Who holds the key |
| The payee and organizer | The same | The same |
| Anyone on the Zcash chain | The amount that reached the swap service's one-time address | The shielded account that paid it |
| Anyone with the swap explorer | Each swap, including the Zcash address it returns money to. A refund's public BNB Chain transaction leads straight to it. No login needed | Your other addresses or your balance |
| 1Click | Both sides of each swap, and your internet address | Your name |
| BNB Chain RPC providers | Which funds and slips your browser looks up, and your internet address | Anything on the Zcash side, beyond what the swap explorer shows everyone |
| Our relayer | Your slip's address, and your internet address | The same |

What can still link you to a contribution:

- **Reusing an address.** The explorer shows where each swap returns ZEC, so a reused address ties contributions together. The page asks for a fresh one each time and refuses the one you used to pay in, but it can't know every address you have used.
- **Timing.** Buying ZEC on an exchange and paying minutes later is easy to match. NoirWallet users get a warning if ZEC arrived within 24 hours.
- **Small groups.** If only three people know about a fund, amounts and times say a lot. Fixed amounts of $5, $10 and $25 help a little.
- **Your internet address.** We don't hide it. Use Tor or a VPN if that matters to you.

The page loads no analytics and nothing from third parties; its two typefaces are served from our own site. The production build enforces this with a content security policy that allows only our own site, 1Click and two BNB Chain RPC providers: [`connect-src`](../app/scripts/build-vercel.ts#L25).

## Other known limits

- **A contribution counts only once it's moved into the fund.** The page does that when the swap lands. If you close it and come back after the deadline, your money doesn't count, but you can still take it back.
- **Paying after the quote expires may lose the money.** That's 1Click's rule, and the pay page says so.
- **A refund follows the dollar, not ZEC.** The fund holds USDT, so if ZEC's price rises before the refund, fewer ZEC come back; if it falls, more do. The page says so.
- **A payee can top up their own fund.** They can add the last few dollars themselves and collect everything, their own money included. A met goal shows that the money is there, not how many people gave it.
- **The $100 cap is on the goal, not the money.** The payment that reaches the goal counts in full, so a fund can end above it. All of it goes to the payee.
- **USDT sent straight to a fund's address is stuck for good.** It belongs to no slip. The site only ever gives out a payment's own one-time address.
- **Nobody can close a fund early,** not even its payee. Money waits for the goal or the deadline, at most 60 days away.
- **USDT is only as good as its issuer.** The contract on BNB Chain can't freeze anyone's balance, but its owner can create more.
- **A payee can fake a cause.** The signature proves who gets the money, not that the story is true. Funds shown on our home page are ones we set up, and demo funds are labelled as demos.
- **The engravings help you recognise a fund or a slip; they prove nothing.** Someone could search for an address whose engraving looks similar. Check the address itself.
- **A printed slip carries its secret.** It prints with the code and a QR code of it, so treat the paper like cash.
