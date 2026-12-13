// npm run receipt:airdrop -- [address] — requests 1 devnet SOL for the receipt signer via the public devnet RPC.
// Devnet only (host + genesis check before the request). No key is needed or read.
import { createDevnetRpc, LAMPORTS_PER_SOL, PUBLIC_DEVNET_RPC } from "../src/receipt/devnet.js";
import { RECEIPT_SIGNER_ADDRESS } from "../src/receipt/receipt.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const address = process.argv[2] ?? RECEIPT_SIGNER_ADDRESS;
  const rpc = createDevnetRpc(PUBLIC_DEVNET_RPC);
  const before = await rpc.balanceLamports(address);
  console.log(`address ${address} (devnet) balance before: ${before / LAMPORTS_PER_SOL} SOL`);
  let sig: string;
  try {
    sig = await rpc.requestAirdrop(address, LAMPORTS_PER_SOL);
  } catch (e) {
    console.error(`airdrop failed: ${e instanceof Error ? e.message : String(e)}`);
    console.error(`manual: https://faucet.solana.com → network Devnet → address ${address} → 1 SOL`);
    process.exitCode = 1;
    return;
  }
  console.log(`airdrop signature: ${sig}`);
  for (let i = 0; i < 20; i++) {
    const [s] = await rpc.signatureStatuses([sig]);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) {
      console.log(`confirmed (${s.confirmationStatus}), err=${JSON.stringify(s.err)}`);
      break;
    }
    await sleep(2000);
  }
  console.log(`balance after: ${(await rpc.balanceLamports(address)) / LAMPORTS_PER_SOL} SOL`);
}

void main();
