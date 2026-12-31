# Every claim and its proof

Each row links the line of code that makes the claim true and the test or check behind it. `npm run check:docs` (in `app/`) fails if a linked line moves or a named test disappears.

"Mainnet" says whether the claim has been shown with a real transaction on BNB Chain. The contracts went live on 28 Dec 2026 ([transaction](https://bscscan.com/tx/0xf3538d1920885f24782a6707beae184164126d47032d978bd9c0a58a483f723c)). The [first real fund](https://enough-of-us.vercel.app/#/fund/0xe0000196cD46344789AF1000C7C08Dc074e7a9BB) took in $5 on 30 Dec, missed its goal and gave the $5 back on 31 Dec. No fund has paid its payee there yet, so those claims still say "Not yet".

| # | Claim | Code | Proof | Mainnet |
|---|---|---|---|---|
| 1 | With NoirWallet, a contribution is always paid from the shielded pool | [`fundingSource: 'shielded' })`](../app/src/lib/zcashWallet.ts#L80) | [`always pays from the shielded pool`](../app/src/lib/zcashWallet.test.ts#L77) | [Paid with no public sender](https://zecblock.com/tx/723d560ccfb11e0a21e05a4f5df338bd8943ae352385ecdd1613476569dd3483) |
| 2 | Any other Zcash wallet can pay by QR code (ZIP-321) | [`export function paymentRequestUri`](../app/src/lib/zcashWallet.ts#L24) | [`builds a ZIP-321 URI any wallet can scan`](../app/src/lib/zcashWallet.test.ts#L46) | Not yet |
| 3 | Return addresses that are public, or that a swap can't pay, are refused | [`if (!info.shielded)`](../app/src/lib/zcash.ts#L387) | [`gives the contributor a clear verdict`](../app/src/lib/zcash.test.ts#L203) | Not needed |
| 4 | Address checks follow the official ZIP-316 test vectors | [`export function decodeUnifiedAddress`](../app/src/lib/zcash.ts#L251) | [`re-encodes each vector to the identical string`](../app/src/lib/zcash.test.ts#L122) | Not needed |
| 5 | You're warned if your ZEC arrived in the last 24 hours (NoirWallet only) | [`export function latestRecentArrival`](../app/src/lib/zcashWallet.ts#L52) | [`finds the latest incoming payment within 24 hours`](../app/src/lib/zcashWallet.test.ts#L53) | Not needed |
| 6 | Exactly $5, $10 or $25 arrives, whatever the swap costs | [`swapType: 'EXACT_OUTPUT'`](../app/src/lib/oneclick.ts#L181) | [`quotes a $5 contribution`](../app/src/lib/oneclick.live.test.ts#L26), against the live service | [Exactly 5 USDT](https://bscscan.com/tx/0x9c99c3999ab658faf064641c0e846f32726ac3b6da2a3e86f7734f0f8bccc13a) |
| 7 | A refund goes back to ZEC at a shielded address | [`swapType: 'EXACT_INPUT'`](../app/src/lib/oneclick.ts#L209) | [`quotes a $5 refund`](../app/src/lib/oneclick.live.test.ts#L42), against the live service | [The refund entered the shielded pool](https://zecblock.com/tx/58ccece4f04c4f4b31a1517f4c367c4a7ffd9cb0f1edd739cfde319bbd35f7dc) |
| 8 | No server of ours is sent a Zcash address | [`fetchImpl(`](../app/src/lib/oneclick.ts#L139) runs in the browser | The relayer accepts only [`type RelayRequest =`](../app/src/lib/relay.ts#L11), which has no Zcash field. (A refund's address is still public in the swap explorer) | Not needed |
| 9 | A fund can't exist unless its payee signed its exact terms | [`function _isPayeeSignature`](../contracts/src/PotFactory.sol#L146) | `test_createPot_rejectsSignatureFromSomeoneElse`, `test_createPot_rejectsAnyChangedTerm` | [A fund opened with its payee's signature](https://bscscan.com/tx/0x10d746df4b035c1f7bfaffe3534e4a2b3da298ead77eaf8865b168f2c57deaa8) |
| 10 | Only the signed payee can be paid, and only once the goal is met | [`token.safeTransfer(payee, amount)`](../contracts/src/Pot.sol#L220) | `test_release_paysThePayeeOnly_andAnyoneCanTriggerIt`, `invariant_payeeGetsAllOrNothing` | Not yet |
| 11 | If the goal is missed, everyone can take their money back | [`status() == Status.Failed`](../contracts/src/Pot.sol#L281) | `test_refund_everyoneGetsTheirMoneyBackWhenTheGoalIsMissed` | [All $5 went back](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a) (one contributor, us) |
| 12 | Whoever delivers a refund can't redirect it | [`signature) != slip`](../contracts/src/Pot.sol#L241) | `test_refund_relayerCannotRedirectTheMoney` | [Our relayer sent it where the slip signed](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a) |
| 13 | Nobody can block a refund by sending dust | [`if (amount > owed)`](../contracts/src/Pot.sol#L246) | `test_refund_dustCannotBlockASignedRefund` | Not yet |
| 14 | The fund stores no names and no payers' addresses, only one-time keys | [`struct LedgerEntry`](../contracts/src/Pot.sol#L55) | `test_ledger_recordsEveryMovementWithoutNames` | [A contribution, credited to a one-time key](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71) |
| 15 | Contributors never need BNB | [`async function relay(`](../app/server/relay.ts#L54) | `npm run e2e`: "the contributor's key never held BNB or sent a transaction" | Our relayer paid both fees: [contribution](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71), [refund](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a) |
| 16 | The contracts have no owner and can't be upgraded | [`constructor(IERC20 token`](../contracts/src/PotFactory.sol#L71) sets every value once | No function in `contracts/src` checks for an owner or changes the terms | [Verified source](https://repo.sourcify.dev/56/0x19df62F76038472cf186BC83a9D945f8c267225d) |
| 17 | Funds are capped at $100 | [`100e18`](../contracts/script/Deploy.s.sol#L35) | `test_deploy_setsTheTokenAndTheSmallGoalLimits`, `test_createPot_goalBounds` | Read from the live factory on 28 Dec 2026: `MAX_GOAL` is 100 USDT |
| 18 | It works with the real USDT contract | [`BSC_USDT =`](../contracts/script/Deploy.s.sol#L15) | `test_fork_goalMet_payeeIsPaidInRealUsdt` | $5 of real USDT, [in](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71) and [out](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a) |
| 19 | Anyone can put seven requests to a fund's contract without sending them; it refuses the six that cheat and accepts the honest one | [`async tryCall(call, from)`](../app/src/backend/chain.ts#L216), [`export function attemptsFor`](../app/src/lib/attempts.ts#L110) | `npm run e2e`: "Try to cheat this fund" is refused while a fund is open, after a payout and after a missed goal | [The refunded fund](https://enough-of-us.vercel.app/#/fund/0xe0000196cD46344789AF1000C7C08Dc074e7a9BB/cheat) refused all six on 31 Dec 2026. Press **Try all 7** to repeat it |
| 20 | A network failure is never shown as a refusal | [`if (name) return { accepted: false`](../app/src/backend/chain.ts#L224) | [`instead of calling it a refusal`](../app/src/backend/chain.test.ts#L50) | Not needed |
| 21 | Anyone can release a fund that met its goal, with no wallet | [`export function useRelease`](../app/src/hooks.ts#L84) | `npm run e2e`: "anyone can release, and only the payee is paid" | Not yet |
| 22 | The page contacts only our site, 1Click and two BNB Chain RPC providers | [`connect-src`](../app/scripts/build-vercel.ts#L25) | The browser blocks anything else; checked with a request to another host on 22 Dec 2026 | Not needed |
| 23 | A payment survives the page closing: a reopened page finishes it from what the browser saved | [`startSwap<D`](../app/src/lib/slip.ts#L204) saves it before you pay | [`survives the page closing`](../app/src/backend/practice.test.ts#L140) | Not yet |
| 24 | If the swap back to ZEC fails, the money returns to the slip and can be refunded again | [`export function slipState`](../app/src/lib/slipState.ts#L31) offers it | `npm run e2e`: "if the swap back fails, the money returns to the slip and can be tried again" | Not yet |
| 25 | The site refuses a look-alike fund that our factory didn't make | [`if (!ours) throw`](../app/src/backend/chain.ts#L128) | [`never gets a payment address`](../app/src/backend/chain.test.ts#L80) | Not yet |
| 26 | The site takes no payment that our relayer couldn't move into the fund | [`export async function assertRelayerReady`](../app/src/lib/relay.ts#L115) | [`refuses before anyone pays when the relayer`](../app/src/lib/relay.test.ts#L79) | Not needed |

## Measured numbers

| Number | How it was measured |
|---|---|
| A $5 contribution costs $5.07 of ZEC, and its refund returns $4.76 | 1Click dry quotes, 22 Dec 2026, 15:54 UTC. For $10: $10.13 and $9.72. For $25: $25.32 and $24.60 |
| About 8 minutes in, about 2.5 minutes back | 1Click's own estimates in the same quotes: 460 and 152 seconds |
| Two swaps cost about 6%, 4% and 3% | ZEC returned divided by ZEC paid, for $5, $10 and $25: 93.9%, 95.9%, 97.1% |
| First real contribution: 0.00581474 ZEC ($5.08) paid, $5 counted 4 minutes 5 seconds after Zcash mined it | [Zcash](https://zecblock.com/tx/723d560ccfb11e0a21e05a4f5df338bd8943ae352385ecdd1613476569dd3483) at 01:34:52 UTC and [BNB Chain](https://bscscan.com/tx/0xf5e3630bc05e50fb9028c4e1a42de0613f395cb180ba0f05213d4e062af99b71) at 01:38:57 UTC on 30 Dec 2026. The dollar value is 1Click's |
| Moving it into the fund cost our relayer 0.0000135 BNB, under a cent | The same transaction: 270,531 gas at 0.05 gwei |
| First real refund: 0.00454147 ZEC ($4.69), in the shielded pool 2 minutes 9 seconds after the fund paid it out | [BNB Chain](https://bscscan.com/tx/0xdfb82bf2be7c9cae0d45fed18e5e9e4915326099a71765189c69247d52b98c7a) at 15:34:18 UTC and [Zcash](https://zecblock.com/tx/58ccece4f04c4f4b31a1517f4c367c4a7ffd9cb0f1edd739cfde319bbd35f7dc) at 15:36:27 UTC on 31 Dec 2026. 1Click reported slightly less, 0.00447147 ZEC ($4.62). We use what Zcash shows, at 1Click's price of $1,032.86 |
| There and back: 92% of the dollars, 78% of the ZEC | $4.69 of $5.08, and 0.00454147 of 0.00581474 ZEC. ZEC's price rose 18% while the fund held dollars |
| Sending the refund cost our relayer 0.0000075 BNB, under a cent | The same transaction: 150,699 gas at 0.05 gwei |
| 24 end-to-end checks | `npm run e2e` |
| 20,480 random calls per invariant run | `forge test --match-path "contracts/test/invariant/*"` |

## What's simulated

- **Practice mode:** the money, the swaps and the other contributors. Slip keys and refund signatures are real. Every practice screen says so.
- **The local test chain:** the 1Click service, replaced by [a stand-in](../app/scripts/mock-oneclick.ts) that pays out with real USDT transfers on a private copy of BNB Chain.
