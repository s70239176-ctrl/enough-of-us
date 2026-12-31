# What it was like to build on this stack

Notes for the NoirWallet, NEAR Intents and BNB Chain teams, from building Enough of Us in December 2026. It's mostly about integration. We've made two real payments and one real refund so far, on 30 and 31 Dec 2026. The wallet cancelled our very first try before it reached the chain. The payments then took about four and three minutes, and the refund about two.

## NoirWallet's Zcash Wallet Adapter (`@rhea-finance/zcash-wallet-adapter` 0.2.13)

**What worked**

- Paying from the shielded pool takes one call and one option, and shielded is the default. Privacy is the easy path.
- The types are complete. We built and tested our whole wrapper without installing the extension, by passing the adapter a fake provider.

**What would have helped**

1. **A way to ask for a fresh address.** This is our biggest request. Swap services publish the address they return ZEC to, so any app that pays through a swap needs a new shielded address each time. The adapter only lists existing accounts, so our users must make an address by hand and paste it.
2. **A documented unit for `timestamp` in the transaction history.** The type is `number`. We accept both seconds and milliseconds and tell them apart by size: [`export function toSeconds`](../app/src/lib/zcashWallet.ts#L47).
3. **A warning for apps about `tu1` addresses.** The wallet's new Quantum-Safe addresses are public. An app that asks someone to paste "your Zcash address" may now be given one. We refuse them and name the right menu.
4. **More time for a payment to be mined, or a way to hear that it wasn't.** Noir Wallet 2.3.2 gives a Zcash payment five blocks. That was a little over two minutes on 30 Dec 2026, and is probably why our first payment was cancelled. The app had its transaction id and kept waiting. A status the app could ask for would let it say so at once.
5. **Documented values for `type` in the history.** It's a plain `string`, so our check for incoming payments matches several likely spellings: [`const INCOMING`](../app/src/lib/zcashWallet.ts#L44). A fixed list would make that safe.

## NEAR Intents 1Click

**What worked**

- Quotes need no key, and any website may call the service. That let us keep our own server out of the path of every Zcash address.
- `EXACT_OUTPUT` made round contributions possible: exactly $5 arrives, and the swap cost sits on the payer's side.
- Dry quotes made it easy to measure real costs before spending anything.

**What would have helped**

1. **A clear statement on shielded recipients.** We couldn't find a page that says which Zcash addresses can be paid, or which part of a unified address gets paid. For a privacy app that's the central question. We asked with dry quotes on 30 Dec 2026: `u1` addresses with an Orchard receiver are accepted. `zs1`, `zu1`, `tu1` and Sapling-only `u1` addresses are refused with "recipient is not valid", which doesn't say why.
2. **Return addresses hidden from the public explorer.** It shows each swap's refund address with no login. We warn people and insist on fresh addresses, but most won't expect it.
3. **Published minimums.** We found them by trying: about $0.82 of USDT and 0.0013 ZEC on 22 Dec 2026.
4. **A clearer rejection for scripts.** Some default HTTP clients get Cloudflare error 1010. Sending our own user agent fixed it: [`headers['user-agent']`](../app/src/lib/oneclick.ts#L135).

## BNB Chain

**What worked**

- Fees are low enough to give away. At 0.05 gwei, a refund costs well under a cent, so one small wallet can pay everyone's gas.
- Testing against a copy of mainnet was quick, and it found a bug that ordinary tests couldn't.

**What to watch for**

1. **Ordinary accounts may have code.** Wallets can now attach code to normal accounts (EIP-7702). OpenZeppelin's `SignatureChecker` treats those as contract wallets and rejects their owners' genuine signatures. Check the plain signature first: [`function _isPayeeSignature`](../contracts/src/PotFactory.sol#L146).
2. **USDT has 18 decimals here**, not the 6 it has on Ethereum. Our deploy script refuses anything else.
3. **Public RPCs limit log queries.** We keep the fund's history in contract storage instead, so it loads from any provider.
