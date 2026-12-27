# Deployments

**BNB Chain mainnet:** not deployed yet.

Once it is, `app/src/deployments/56.json` is the only record of what's live. The website, the relayer and the proof page all read that file, and a script fills it in from the chain itself, so an address can't be mistyped.

## Deploy the contracts

You need [Foundry](https://getfoundry.sh) and a wallet with about 0.001 BNB. Deployment costs about 0.00026 BNB at 0.05 gwei. Use a new wallet that holds nothing else: it has no role after deployment.

```powershell
# 1. Store the deployer's key, encrypted, on your machine. It asks for the key and a password.
cast wallet import deployer --interactive

# 2. Rehearse on a copy of mainnet. This sends nothing.
forge script contracts/script/Deploy.s.sol --fork-url https://bsc-dataseed.bnbchain.org --account deployer

# 3. Deploy.
forge script contracts/script/Deploy.s.sol --rpc-url https://bsc-dataseed.bnbchain.org --account deployer --broadcast
```

The script refuses any chain but BNB Chain, and any token without 18 decimals.

## Record it

```powershell
cd app
npm run deployment -- record
```

This reads the factory's settings back from the chain, and refuses a factory with the wrong token or goal limits.

## Verify the source

Use the three addresses that `record` wrote to `56.json`. A free [Etherscan API key](https://etherscan.io/apidashboard) covers BscScan; Etherscan says [verification stays free on every network it supports](https://kb.etherscan.com/whats-changing-in-the-free-api-tier-coverage-and-why).

```powershell
$rpc = "https://bsc-dataseed.bnbchain.org"
forge verify-contract <factory> contracts/src/PotFactory.sol:PotFactory --chain 56 --rpc-url $rpc --guess-constructor-args --watch --etherscan-api-key <key>
forge verify-contract <potImplementation> contracts/src/Pot.sol:Pot --chain 56 --rpc-url $rpc --constructor-args $(cast abi-encode "constructor(address)" <forwarderImplementation>) --watch --etherscan-api-key <key>
forge verify-contract <forwarderImplementation> contracts/src/SlipForwarder.sol:SlipForwarder --chain 56 --watch --etherscan-api-key <key>
```

When BscScan shows the source, run `npm run deployment -- mark-verified`.

## Deploy the website and the relayer

Both deploy as one Vercel project:

1. Import the repository and set the root directory to `app`. `app/vercel.json` holds the build settings.
2. Set the environment variables:

| Variable | Needed? | Value |
|---|---|---|
| `RELAYER_PRIVATE_KEY` | Yes, marked sensitive | A new wallet that holds about $0.50 of BNB for gas and nothing else |
| `BSC_RPC_URLS` | No | Your own RPC addresses for the relayer, separated by commas |
| `VITE_REPO_URL` | No | Shows a source link in the footer |

3. Open `/api/relay` on the live site. It shows the relayer's address and its gas balance, or says what's missing.

## Record the evidence

```powershell
npm run deployment -- add-pot <address> "<label>" "<story>"
npm run deployment -- add-evidence bsc-tx <hash> "<what it shows>"
npm run deployment -- add-evidence swap <1Click deposit address> "<what it shows>"
npm run deployment -- add-evidence zcash-tx <txid> "<what it shows>"
```

Funds must come from the recorded factory. BNB Chain transactions must have succeeded, and swaps must have finished. Each entry then appears on the proof page.
