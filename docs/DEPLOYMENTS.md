# Deployments

**BNB Chain mainnet:** not deployed yet.

Once it is, `app/src/deployments/56.json` is the only record of what's live. The website, the relayer and the proof page all read that file, and a script fills it in from the chain itself, so an address can't be mistyped.

## Deploy the contracts

You need [Foundry](https://getfoundry.sh) and a wallet with about 0.001 BNB. A rehearsal on 28 Dec 2026 cost 0.0002 BNB at 0.05 gwei. Use a new wallet that holds nothing else: it has no role after deployment.

```powershell
# 1. Make a new wallet, encrypted on your machine. It asks for a password and prints the address to fund.
cast wallet new deployer

# 2. Rehearse on a copy of mainnet. This sends nothing.
forge script contracts/script/Deploy.s.sol --fork-url https://bsc-dataseed.bnbchain.org --account deployer

# 3. Deploy.
forge script contracts/script/Deploy.s.sol --rpc-url https://bsc-dataseed.bnbchain.org --account deployer --broadcast --slow
```

The script refuses any chain but BNB Chain, and any token without 18 decimals.

## Record it

```powershell
cd app
npm run deployment -- record
```

This reads the factory's settings back from the chain, and refuses a factory with the wrong token or goal limits.

## Verify the source

Use the three addresses that `record` wrote to `56.json`. [Sourcify](https://sourcify.dev) needs no account:

```powershell
forge verify-contract <factory> contracts/src/PotFactory.sol:PotFactory --chain 56 --verifier sourcify
forge verify-contract <potImplementation> contracts/src/Pot.sol:Pot --chain 56 --verifier sourcify
forge verify-contract <forwarderImplementation> contracts/src/SlipForwarder.sol:SlipForwarder --chain 56 --verifier sourcify
cd app
npm run deployment -- mark-verified sourcify
```

The last command asks Sourcify about all three before it writes anything.

BscScan keeps its own copy. With a free [Etherscan API key](https://etherscan.io/apidashboard), run the same three commands with `--verifier etherscan --etherscan-api-key <key>`, adding `--guess-constructor-args --rpc-url https://bsc-dataseed.bnbchain.org` for the first two. When BscScan shows the source, run `npm run deployment -- mark-verified bscscan`.

## Deploy the website and the relayer

Both deploy as one Vercel project, from the `app` folder. `app/vercel.json` holds the build settings.

1. Link the folder with `vercel link`, then set the environment variables:

| Variable | Needed? | Value |
|---|---|---|
| `RELAYER_PRIVATE_KEY` | Yes, marked sensitive | A wallet that holds about $1 of BNB for gas and nothing else. The deployer's wallet will do: it has no power over the contracts |
| `BSC_RPC_URLS` | No | Your own RPC addresses for the relayer, separated by commas |
| `VITE_REPO_URL` | No | Shows a source link in the footer |

2. Run `vercel deploy --prod`. The build runs on Vercel's machine.
3. Open `/api/relay` on the live site. It shows the relayer's address and its gas balance, or says what's missing.

## Record the evidence

```powershell
npm run deployment -- add-pot <address> "<label>" "<story>"
npm run deployment -- add-evidence bsc-tx <hash> "<what it shows>"
npm run deployment -- add-evidence swap <1Click deposit address> "<what it shows>"
npm run deployment -- add-evidence zcash-tx <txid> "<what it shows>"
```

Funds must come from the recorded factory. BNB Chain transactions must have succeeded, and swaps must have finished. Each entry then appears on the proof page.
