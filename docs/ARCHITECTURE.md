# Architecture

```mermaid
flowchart LR
  subgraph browser[Contributor's browser]
    slip[Return slip: a one-time key]
  end
  wallet[NoirWallet, or any Zcash wallet]
  oneclick[NEAR Intents 1Click]
  relayer[Relayer: pays gas only]
  subgraph bnb[BNB Chain]
    fwd[Forwarder: one address per slip]
    pot[Fund, the Pot contract: holds USDT, enforces the rules]
    payee[Payee who signed the fund's terms]
  end

  browser -- quote and status --> oneclick
  wallet -- shielded ZEC --> oneclick
  oneclick -- exactly $5, $10 or $25 in USDT --> fwd
  browser -- sweep, release, signed refund --> relayer
  relayer --> pot
  fwd -- sweep --> pot
  pot -- goal met --> payee
  pot -- goal missed, slip signed --> oneclick
  oneclick -- ZEC --> fresh[Fresh shielded address]
```

## Where things live

| Path | What it is |
|---|---|
| `contracts/src/PotFactory.sol` | Creates funds from terms their payee signed |
| `contracts/src/Pot.sol` | One cause: contributions, release, refunds, public ledger |
| `contracts/src/SlipForwarder.sol` | The one-time landing address for one slip's money |
| `app/src/lib` | Slips, signatures, Zcash addresses, 1Click client, NoirWallet |
| `app/src/backend` | One interface, two implementations: BNB Chain, and practice mode |
| `app/src/pages` | The website |
| `app/server` | The relayer, deployed as one Vercel function |
| `app/scripts` | Local mainnet fork, end-to-end check, production build, deployment records |

## A contribution

1. The browser makes a key, the **return slip**, and works out the slip's forwarder address with CREATE2. Nothing is deployed yet; the address can already receive USDT.
2. It asks 1Click for an exact-output quote: precisely $5, $10 or $25 of USDT to that forwarder, with unused ZEC returned to a fresh shielded address. (If that's worth less than 1Click's fee to send it back, 0.00032 ZEC on 30 Dec 2026, it isn't returned.)
3. The contributor saves the slip, then pays the quoted ZEC from their shielded balance.
4. When the USDT lands, the relayer calls [`function sweep(`](../contracts/src/Pot.sol#L178). The fund deploys the forwarder, pulls the money in, credits the slip and adds a ledger line.

## A refund

1. After a missed deadline, the contributor gives a new shielded address. The browser gets a 1Click quote for USDT back to ZEC.
2. The slip signs an EIP-712 message fixing the fund, the destination, the amount, a nonce and an expiry 30 minutes away.
3. The relayer submits it to [`function refund(`](../contracts/src/Pot.sol#L232). If the swap fails, 1Click returns the USDT to the slip's own forwarder, and the slip can try again.

## Decisions worth explaining

**A forwarder per slip.** 1Click delivers a plain token transfer, which says nothing about who sent it. A separate address per slip tells the fund whose money is whose, with no server keeping a list. It's a minimal clone, and only the fund can empty it.

**Exact output.** Round amounts look alike, and the fund's total stays predictable. The swap cost is added to the ZEC side, where the contributor sees it before paying.

**The fund closes when the goal is met.** Money that arrives afterwards is "late": it never reaches the payee, and its slip can take it back. That avoids asking people to trust a payee with more than they agreed to raise.

**`raised` never goes down.** Refunds don't reduce it, so a fund's outcome can't flip after the deadline.

**The ledger is on-chain storage, not event logs.** Public BNB Chain RPCs limit log queries, and a history that sometimes fails to load would undermine the one thing the page must prove. It costs one storage slot per line.

**The browser talks to 1Click directly.** 1Click allows any origin, so no server of ours is ever sent a Zcash address. We also leave out its optional `referral` tag, which would label every one of our swaps in the public explorer.

**Practice mode runs the contract's rules, not a slideshow.** It follows the same state machine and checks the same EIP-712 signatures, and its tests repeat the Solidity scenarios. "Make something go wrong" breaks only the simulated swap: what follows runs on the screens and rules a live failure would use.

**TypeScript and Solidity can't drift apart.** Digests and addresses computed in TypeScript are compared with values pinned in `test_vectors`, and the ABIs are generated from the compiler's output.

**The production build is what we test.** `npm run build:vercel` writes the static site and a single bundled relayer function, and `npm run serve:output` serves exactly those files, with the same security headers, on your machine.

## Contract limits

| Limit | Value |
|---|---|
| Goal | $1 to $100 |
| Time to the deadline | 5 minutes to 60 days |
| Title, details | 80 bytes, 600 bytes |
| Refund signature | Any expiry; the app uses 30 minutes |

## Gas

Measured with `forge test --gas-report`, at the 0.05 gwei BNB Chain charged on 22 Dec 2026:

| Call | Typical gas | BNB |
|---|---|---|
| Deploy everything | 5,121,013 | 0.00026 |
| Create a fund | 352,227 | 0.000018 |
| Sweep a first contribution | 251,173 | 0.000013 |
| Release | 81,189 | 0.000004 |
| Refund, at most | 144,911 | 0.000007 |
