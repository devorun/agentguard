import { COINGECKO_API_URL, type Verdict } from "../api";

/** Required on every section that shows data derived from CoinGecko (Builder Kit wording). */
export function Attribution({ onchain = true }: { onchain?: boolean }) {
  return (
    <p className="attribution">
      <a href={COINGECKO_API_URL} target="_blank" rel="noopener noreferrer">
        Data by Coingecko API
      </a>
      {onchain && (
        <a href="https://www.geckoterminal.com" target="_blank" rel="noopener noreferrer">
          On-chain data provided by GeckoTerminal
        </a>
      )}
    </p>
  );
}

export function NetworkBadges() {
  return (
    <div className="badges" aria-label="Networks">
      <span className="chip mainnet" title="Mainnet is only read: quotes without taker, CoinGecko onchain data, RPC mint account">
        mainnet read
      </span>
      <span className="chip devnet" title="Decision Receipt memos are written to Solana devnet only">
        devnet receipt
      </span>
    </div>
  );
}

const VERDICT_TEXT: Record<Verdict, string> = { ALLOW: "ALLOW", MANUAL_CONFIRM: "MANUAL_CONFIRM", BLOCK: "BLOCK" };

export function Verdict({ v }: { v: Verdict }) {
  return <span className={`verdict ${v}`}>{VERDICT_TEXT[v]}</span>;
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  return (
    <button
      type="button"
      className="btn small ghost copy"
      onClick={async (e) => {
        const b = e.currentTarget;
        try {
          await navigator.clipboard.writeText(text);
          b.textContent = "Copied";
        } catch {
          b.textContent = "Copy failed";
        }
        setTimeout(() => (b.textContent = label), 1500);
      }}
    >
      {label}
    </button>
  );
}
