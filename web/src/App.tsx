export function App() {
  return (
    <>
      <nav className="nav" aria-label="Main">
        <div className="wrap">
          <a className="brand" href="#top">
            <img src="/logo.svg" alt="" width="30" height="30" />
            AgentGuard
          </a>
        </div>
      </nav>
      <main className="wrap" id="top">
        <header className="hero">
          <div>
            <p className="eyebrow">Pre-trade gate for Solana AI agents</p>
            <h1>
              Your agent can't buy what it <em>can't sell.</em>
            </h1>
          </div>
          <img className="hero-mark" src="/logo.svg" alt="AgentGuard logo" />
        </header>
      </main>
    </>
  );
}
