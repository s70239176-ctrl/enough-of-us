# Our own review of the contracts

31 December 2026. **This is not an audit.** We wrote these contracts and we reviewed them; nobody outside the project has. An outside audit still comes before any goal above $100.

**Result: we found no way for anyone to take, redirect or lock another person's contribution.** We did find four limits we had never told anyone about, a way to waste the relayer's gas, a mistake on our security page, and three smaller faults in the site. The contracts themselves didn't need to change, so the live ones are the ones we reviewed.

## What we checked

| Check | Result |
|---|---|
| Is the code on BNB Chain the code in this repository? | Yes. All three contracts match a fresh build byte for byte, once their fixed settings are set aside. Those read back as USDT and goals from $1 to $100 |
| Can anyone take over the templates every fund is copied from? | No. Both are locked |
| Every line read, for access, order of events, rounding, signatures and re-entry | The findings below |
| [Slither](https://github.com/crytic/slither), a standard bug finder | 19 reports, none a flaw. [What they were](#what-slither-reported) |
| An attacker making random moves across two funds that share a payee and contributors | 30,000 moves, and 30,000 more by our older test. No attack worked, and every slip was always owed exactly its own money: `invariant_everyAttackFails`, `invariant_eachSlipIsOwedItsOwnMoney`, `invariant_solventAndPaidExactly` |
| A token that calls back into the fund in the middle of a payment | Every attempt refused: `test_reentry_aSweepInsideASweepFails`, `test_reentry_aSweepInsideAReleaseFails`, `test_reentry_aSweepInsideARefundFails` |
| Do our tests notice when a contract is wrong? We broke the contracts in 57 ways, one at a time | The tests caught 55. The other two showed gaps in the tests, not in the contracts, and are now caught too |

## What we found

### Limits of the design

These are how the contracts work, and they can't be changed now. We had not said so before.

1. **A payee can top up their own fund.** If a fund is short of its goal, the payee can add the difference themselves and collect everything, their own money included. It costs them only the swap or gas. Every fund that pays out only when its goal is met has this problem, and one that can't see who pays can't prevent it. Treat a met goal as "the money is there", not as "this many people agreed": `test_limit_thePayeeCanTopUpTheirOwnFund`.
2. **The $100 cap is on the goal, not on the money.** The payment that reaches the goal counts in full, so a $100 fund that stands at $99 can end at $124. All of it goes to the payee. Our pages said "funds are capped at $100"; they now say goals are: `test_limit_theLastPaymentCanPassTheGoal`.
3. **Money sent straight to a fund's address is stuck.** Each payment has its own one-time address, and that is how a fund knows whose it is. The site only ever gives out those. USDT sent to the fund's own address belongs to no slip, so nobody can take it out: `test_limit_moneySentStraightToTheFundIsStuck`.
4. **Nobody can close a fund early, not even its payee.** Contributions wait for the goal or the deadline, which can be at most 60 days away.

### Faults, now fixed

5. **One dollar could waste the relayer's gas.** A slip may take its money back in parts. Our relayer refused to move *contributions* under $1, but it would send any number of far smaller refunds, paying gas for each. Nobody's contribution was at risk; the relayer would have run dry and stopped helping. It now refuses refunds under $1 too: [`action.amount < minAmount`](../app/server/relay.ts#L66). Our security page had claimed this already.
6. **Specks could bury a fund's statement.** Anyone can send a fund a speck of USDT for less than a cent in gas, and each adds a line to its public ledger. The site now leaves out payments under $1 and says how many: [`export const isSpeck`](../app/src/lib/pot.ts#L45).
7. **A copied transaction looked like a failure.** Anyone who sees a payee's signed terms on their way to the chain can submit them first. That opens the very same fund, but the payee's own transaction then fails, and the page said so. It now checks whether the fund exists: [`if (opened) return null`](../app/src/lib/payeeWallet.ts#L75).
8. **A title could be made to read backwards.** Unicode has invisible characters that reverse the text after them. The site now removes them from titles and descriptions: [`export function plainText`](../app/src/lib/format.ts#L8).
9. **We were wrong about USDT.** Our security page said its issuer can freeze it. That's true on some chains, but the USDT contract on BNB Chain has no such function and can't be upgraded. What its owner can do is create more.

### Gaps in our tests, now closed

- **The guard against re-entry had no test.** USDT never calls back into a fund, so nothing would have shown if the guard were missing. We removed it from `sweep`, `release` and `refund` in turn, and our older tests never noticed. Three new tests do.
- **Two edges weren't tried:** a refund in the very last second its signature is valid (`test_refund_signatureWorksInItsLastSecond`), and a fund that lasts exactly 60 days (`test_createPot_deadlineBounds`). Both already worked.

## What Slither reported

- **One "high": a balance read before an outside call, in `sweep`.** That is deliberate. The fund measures what arrived instead of trusting a number, and the re-entry guard stops anyone calling back in between. We tested that with a token that tries.
- **Five "medium".** Two dislike `== 0`, which here only turns away empty requests. Three point at return values we ignore on purpose: the address of a clone we had already worked out, the amount a one-time address says it sent (we measure it instead), and the detail of a signature error.
- **Six "low".** Four mention the block's time. Three of those are deadlines and expiry times, where a moment either way doesn't matter, and one has nothing to do with time. One wants an event the factory already emits. One is the same guarded call as the "high".
- **Seven about naming style.**

## What this review can't tell you

We share our own blind spots. Random testing shows that a problem didn't turn up, not that there is none. And 1Click, which holds the money while it is being swapped, is outside these contracts altogether.

## Run it yourself

```bash
forge test --match-path "contracts/test/Review.t.sol"
forge test --match-path "contracts/test/invariant/*"
```
