/**
 * Everything the live site depends on, on one machine: a fork of BNB Chain mainnet (real USDT contract), the pot
 * factory, a mock 1Click, and the same relayer code that runs in production. Used by scripts/e2e-local.ts (automated)
 * and scripts/dev-local.ts (click through it in a browser).
 *
 * Every key here is random and made for this run; every balance exists only on the local fork.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  type Address,
  type Hex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  erc20Abi,
  http,
  keccak256,
  pad,
  parseEther,
  parseGwei,
  parseUnits,
  toHex,
} from 'viem';
import { type PrivateKeyAccount, generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createRelayerChain } from '../server/chain';
import { toNodeHandler } from '../server/node';
import { createRelayer } from '../server/relay';
import type { Deployment } from '../src/deployments';
import { potAbi, potFactoryAbi } from '../src/lib/abi.generated';
import { BSC_PUBLIC_RPCS } from '../src/lib/chains';
import { BSC_USDT, MAX_GOAL_USD, MIN_GOAL_USD, MIN_RELAYED_SWEEP_USD, USDT_DECIMALS } from '../src/lib/constants';
import { type PotParams, createPotTypedData, predictPot } from '../src/lib/eip712';
import { OneClickClient } from '../src/lib/oneclick';
import { describeDeployment } from './deployment';
import { startMockOneClick } from './mock-oneclick';

export const LOCAL_CHAIN_ID = 31337;
export const usdt = (dollars: number) => parseUnits(String(dollars), USDT_DECIMALS);

function anvilPath(): string {
  const exe = process.platform === 'win32' ? 'anvil.exe' : 'anvil';
  const installed = `${homedir()}/.foundry/bin/${exe}`;
  return existsSync(installed) ? installed : exe;
}

async function until(what: string, check: () => Promise<boolean>, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check().catch(() => false)) return;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export type LocalStack = Awaited<ReturnType<typeof startLocalStack>>;

export async function startLocalStack(ports = { rpc: 28545, oneClick: 28787, relayer: 28788 }) {
  const rpcUrl = `http://127.0.0.1:${ports.rpc}`;
  // The fork fetches mainnet state as it is needed. The first public node forgets state after a few minutes and the
  // second keeps it for over an hour (measured 22 Dec 2026), so a local site stays usable while someone looks around.
  const forkUrl = process.env.BSC_RPC_URL ?? BSC_PUBLIC_RPCS[1];
  const chain = defineChain({
    id: LOCAL_CHAIN_ID,
    name: 'Local BNB Chain fork',
    nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const transport = http(rpcUrl, { timeout: 60_000 });
  const client = createPublicClient({ chain, transport, pollingInterval: 100 });
  const test = createTestClient({ chain, transport, mode: 'anvil' });

  const closers: (() => void)[] = [];
  const close = () => {
    for (const fn of closers.splice(0).reverse()) fn();
  };
  try {
    if (await client.getChainId().then(() => true, () => false)) throw new Error(`Port ${ports.rpc} is already in use.`);
    const anvil: ChildProcess = spawn(
      anvilPath(),
      ['--fork-url', forkUrl, '--chain-id', String(LOCAL_CHAIN_ID), '--port', String(ports.rpc), '--silent'],
      { stdio: 'ignore' },
    );
    closers.push(() => anvil.kill());
    let failed: Error | undefined;
    anvil.once('error', (error) => (failed = error));
    await until('Anvil (is Foundry installed and the BNB Chain RPC reachable?)', async () => {
      if (failed) throw failed;
      return (await client.getChainId()) === LOCAL_CHAIN_ID;
    });

    const newWallet = async (bnb: string): Promise<PrivateKeyAccount> => {
      const account = privateKeyToAccount(generatePrivateKey());
      await test.setBalance({ address: account.address, value: parseEther(bnb) });
      return account;
    };

    // USDT keeps balances in a mapping. Find its storage slot by trying, and prove each write through balanceOf.
    const usdtBalance = (address: Address) =>
      client.readContract({ address: BSC_USDT, abi: erc20Abi, functionName: 'balanceOf', args: [address] });
    let balanceSlot: bigint | undefined;
    const slotFor = (address: Address, slot: bigint) =>
      keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [address, slot]));
    async function setUsdt(address: Address, amount: bigint) {
      for (const slot of balanceSlot === undefined ? [0n, 1n, 2n, 3n, 4n, 5n] : [balanceSlot]) {
        const index = slotFor(address, slot);
        const before = (await client.getStorageAt({ address: BSC_USDT, slot: index })) ?? pad('0x0');
        await test.setStorageAt({ address: BSC_USDT, index, value: pad(toHex(amount)) });
        if ((await usdtBalance(address)) === amount) {
          balanceSlot = slot;
          return;
        }
        await test.setStorageAt({ address: BSC_USDT, index, value: pad(before) });
      }
      throw new Error('Could not set a USDT balance on the fork');
    }

    // The mock's treasury pays with real USDT transfers, so pots receive money exactly as they would from 1Click.
    const treasury = await newWallet('10');
    const treasuryWallet = createWalletClient({ account: treasury, chain, transport });
    await setUsdt(treasury.address, usdt(1_000_000));
    async function deliverUsdt(to: Address, amount: bigint): Promise<Hex> {
      const hash = await treasuryWallet.writeContract({ address: BSC_USDT, abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
      await client.waitForTransactionReceipt({ hash });
      return hash;
    }

    const artifact = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../contracts/out/PotFactory.sol/PotFactory.json', import.meta.url)), 'utf8'),
    ) as { bytecode: { object: Hex } };
    const deployer = createWalletClient({ account: await newWallet('1'), chain, transport });
    const deployTx = await deployer.deployContract({
      abi: potFactoryAbi,
      bytecode: artifact.bytecode.object,
      args: [BSC_USDT, usdt(MIN_GOAL_USD), usdt(MAX_GOAL_USD)],
    });
    await client.waitForTransactionReceipt({ hash: deployTx });
    const deployment: Deployment = await describeDeployment(client, deployTx, BSC_USDT);

    const oneClick = await startMockOneClick(
      { usdtBalance, deliverUsdt, newDepositAddress: () => privateKeyToAccount(generatePrivateKey()).address },
      ports.oneClick,
    );
    closers.push(oneClick.close);

    const relayerAccount = await newWallet('0.01');
    const relayer = createServer(
      toNodeHandler(
        createRelayer({
          chain: createRelayerChain({
            chain,
            rpcUrls: [rpcUrl],
            account: relayerAccount,
            factory: deployment.factory,
            token: BSC_USDT,
            maxGasPriceWei: parseGwei('10'),
          }),
          reportDeposit: (d) => new OneClickClient({ baseUrl: oneClick.url }).submitDeposit(d.txHash, d.depositAddress).then(() => undefined),
          minSweep: usdt(MIN_RELAYED_SWEEP_USD),
        }),
      ),
    );
    await new Promise<void>((resolve, reject) => {
      relayer.once('error', reject);
      relayer.listen(ports.relayer, '127.0.0.1', resolve);
    });
    closers.push(() => relayer.close());

    const chainNow = async () => Number((await client.getBlock()).timestamp);
    const payee = await newWallet('1');

    /** The payee signs the terms and submits them from their own wallet, as on the live site. */
    async function createPot(terms: { title: string; details: string; goalUsd: number; seconds: number }): Promise<Address> {
      const params: PotParams = {
        payee: payee.address,
        goal: usdt(terms.goalUsd),
        deadline: BigInt((await chainNow()) + terms.seconds),
        salt: generatePrivateKey(),
        title: terms.title,
        details: terms.details,
      };
      const signature = await payee.signTypedData(createPotTypedData(params, deployment.factory, LOCAL_CHAIN_ID));
      const hash = await createWalletClient({ account: payee, chain, transport }).writeContract({
        address: deployment.factory,
        abi: potFactoryAbi,
        functionName: 'createPot',
        args: [params, signature],
      });
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error('createPot reverted');
      return predictPot(params, deployment.factory, deployment.potImplementation);
    }

    /** What an attacker could do: send a slip one unit of USDT and sweep it in directly, without the relayer. */
    async function dust(pot: Address, slip: Address): Promise<void> {
      const contract = { address: pot, abi: potAbi, args: [slip] } as const;
      await deliverUsdt(await client.readContract({ ...contract, functionName: 'forwarderOf' }), 1n);
      await client.waitForTransactionReceipt({ hash: await treasuryWallet.writeContract({ ...contract, functionName: 'sweep' }) });
    }

    return {
      chain,
      client,
      deployment,
      payee,
      relayer: relayerAccount.address,
      urls: { rpc: rpcUrl, oneClick: oneClick.url, relayer: `http://127.0.0.1:${ports.relayer}/api` },
      usdtBalance,
      deliverUsdt,
      createPot,
      dust,
      chainNow,
      async warp(seconds: number) {
        await test.increaseTime({ seconds });
        await test.mine({ blocks: 1 });
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
