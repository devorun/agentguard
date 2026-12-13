// Memo transaction building and signing with @solana/kit (Web Crypto Ed25519; works on Workers and Node).
// The memo instruction is built by hand: Memo v2 program, UTF-8 data, no accounts (the fee payer is the only signer).
import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  createKeyPairSignerFromPrivateKeyBytes,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionSize,
  LEGACY_TRANSACTION_SIZE_LIMIT,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { MEMO_MAX_BYTES, MEMO_PROGRAM_ADDRESS, RECEIPT_SIGNER_ADDRESS } from "./receipt.js";

export function memoInstruction(memo: string): Instruction {
  const data = new TextEncoder().encode(memo);
  if (data.length > MEMO_MAX_BYTES) throw new Error(`memo is ${data.length} bytes (limit ${MEMO_MAX_BYTES})`);
  return { programAddress: address(MEMO_PROGRAM_ADDRESS), data };
}

/** RECEIPT_SIGNER_KEY (base64 of the 32-byte Ed25519 private key) → signer. Refuses a key that is not AgentGuard's receipt address. */
export async function receiptSigner(secretBase64: string, expected = RECEIPT_SIGNER_ADDRESS): Promise<KeyPairSigner> {
  const bin = atob(secretBase64.trim());
  if (bin.length !== 32) throw new Error("receipt key must be 32 bytes");
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  try {
    const signer = await createKeyPairSignerFromPrivateKeyBytes(bytes);
    if (signer.address !== expected) throw new Error("receipt key does not match the published receipt signer address");
    return signer;
  } finally {
    bytes.fill(0);
  }
}

export interface SignedMemoTx {
  wireBase64: string;
  signature: string;
  sizeBytes: number;
}

export async function signedMemoTransaction(signer: KeyPairSigner, latest: { blockhash: string; lastValidBlockHeight: bigint }, memo: string): Promise<SignedMemoTx> {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(signer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(latest.blockhash), lastValidBlockHeight: latest.lastValidBlockHeight }, m),
    (m) => appendTransactionMessageInstruction(memoInstruction(memo), m),
  );
  const tx = await signTransactionMessageWithSigners(message);
  const sizeBytes = getTransactionSize(tx);
  if (sizeBytes > LEGACY_TRANSACTION_SIZE_LIMIT) throw new Error(`transaction is ${sizeBytes} bytes (limit ${LEGACY_TRANSACTION_SIZE_LIMIT})`);
  return { wireBase64: getBase64EncodedWireTransaction(tx), signature: getSignatureFromTransaction(tx), sizeBytes };
}
