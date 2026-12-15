export default function DisclaimerPage() {
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Disclaimer</h2>
        <p className="muted small">Last updated: December 11, 2026</p>
        <p>
          Testnet only. Experimental and unaudited. Tokens have no real value. Please read this disclaimer
          carefully before using LiberSwap. By accessing or using this application, you agree to this disclaimer in
          full. If you do not agree, do not use LiberSwap.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>1. Testnet status</h3>
        <p>
          LiberSwap operates exclusively on QMS Testnet. It is experimental software for evaluation, not a production
          financial service. Testnet networks can be reset, restarted from a new genesis, or discontinued at any
          time without notice. After a restart, previously deployed contracts, balances, pools, and history may
          cease to exist or may be replaced by new deployments at different addresses.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>2. No real value</h3>
        <p>
          All tokens shown or distributed through LiberSwap — including kUSDC, kUSDT, lUSD, launched tokens, and LP
          tokens — are testnet tokens with no monetary value, no redemption rights, and no claim on any person or entity.
          They cannot be exchanged for real money, goods, or services, and any &quot;price&quot; displayed in the
          app is a testnet quotation for evaluation and interface purposes only.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>3. Not financial advice</h3>
        <p>
          Nothing in this application — including documentation, prices, charts, risk summaries, or token
          information — is financial, investment, legal, or tax advice. Do not rely on any information shown here
          when making decisions involving real assets. Always do your own research and consult qualified
          professionals where appropriate.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>4. Experimental and unaudited software</h3>
        <p>
          LiberSwap smart contracts, indexer, and frontend are experimental and have not been audited by any
          independent security firm. The software is provided &quot;as is&quot;, without warranties of any kind,
          express or implied, including merchantability, fitness for a particular purpose, and non-infringement.
          Bugs, vulnerabilities, or unexpected behavior may result in loss of testnet assets or display of
          incorrect information.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>5. Smart-contract and market risks</h3>
        <p>
          Interacting with smart contracts involves risks, including but not limited to: contract bugs or exploits,
          failed or reverted transactions, price impact and slippage, impermanent loss when providing liquidity,
          malicious or worthless tokens created by third parties through the launch feature, bridge-free network
          halt or reorganization events, and loss of access due to wallet or device failure. Token pages show basic
          on-chain information only; a listed token is not endorsed, verified, or guaranteed by LiberSwap in any way.
        </p>
        <p>
          Some swaps and liquidity actions route through the external QWAP factory and router on QMS Testnet.
          Those contracts are deployed and controlled by a third party, not by LiberSwap. LiberSwap does not audit,
          operate, or guarantee them, and their availability, fees, or behaviour may change without notice. When you
          trade or deposit in a QWAP pool, you accept the risks of that external protocol in addition to the risks
          described here.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>6. lUSD stablecoin, Vault, and oracle risks</h3>
        <p>
          lUSD is an experimental testnet CDP stablecoin. Minting lUSD creates a debt that must be repaid; your
          WETH or QMS collateral can be liquidated if the collateral ratio falls below the liquidation threshold.
          Liquidation is performed by third parties, returns collateral to the liquidator with a bonus, and can
          result in the loss of some or all of your testnet collateral. lUSD has no real value, no issuer guarantee,
          and no redemption right, and its market price is whatever the testnet pool quotes.
        </p>
        <p>
          The Vault prices collateral with two administrator-managed testnet <code>MockOracle</code> contracts.
          They are not market prices, can be changed by the deployer at any time, and are not resistant to
          manipulation. A price update or a stale feed can make a healthy vault liquidatable or block new borrowing.
          Do not use this deployment as a production price oracle or stablecoin system. The contracts are unaudited
          and may contain bugs that cause loss of testnet assets or incorrect accounting.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>7. Non-custodial; your keys, your responsibility</h3>
        <p>
          LiberSwap is non-custodial: it never takes possession of your assets or private keys. You are solely
          responsible for safeguarding your wallet, seed phrase, and private keys. Never share them with anyone,
          including anyone claiming to be part of the LiberSwap team — we will never ask for them. If you lose access
          to your wallet, no one can recover your assets.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>8. Eligibility and local laws</h3>
        <p>
          You are responsible for ensuring that your use of this testnet application complies with the laws and
          regulations applicable to you. This application may not be available or permitted in some jurisdictions.
          By using LiberSwap you represent that you are legally permitted to do so where you are located.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>9. Third-party services and links</h3>
        <p>
          LiberSwap connects to the QMS network, public RPC endpoints, block explorers, faucets, and wallet software
          operated by third parties. Links to external services are provided for convenience only. We are not
          responsible for the availability, accuracy, or security of any third-party service, and inclusion of a
          link does not imply endorsement.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>10. No guarantees of availability or accuracy</h3>
        <p>
          We make no guarantees about uptime, response times, or correctness of displayed data. Market history may be
          delayed, incomplete, or unavailable; on-chain values read directly from contracts are authoritative.
          Prices marked with a $1 testnet assumption are assumptions for interface purposes, not market prices.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>11. Limitation of liability</h3>
        <p>
          To the maximum extent permitted by applicable law, the LiberSwap project and its contributors shall not be
          liable for any direct, indirect, incidental, special, or consequential damages arising from use of, or
          inability to use, this application — including loss of testnet assets, lost profits (real or imagined),
          or corrupted data — even if advised of the possibility of such damages.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>12. Trademarks and affiliation</h3>
        <p>
          LiberSwap is an independent experimental project. It is not affiliated with, endorsed by, or sponsored by
          QMS Network, Uniswap, wallets, explorers, or any other third party mentioned in the app or documentation.
          Uniswap V2 contract code is reused under the GPL-3.0 license as described in the repository.
        </p>
        <p className="muted small">
          Questions about this disclaimer: see the <a href="/docs">Documentation</a> page.
        </p>
      </section>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>13. Exclusion of developer liability</h3>
        <p>
          LiberSwap, including its developers, contributors, maintainers, operators, and anyone involved in
          creating, deploying, or maintaining this application, is not responsible or liable — to the maximum
          extent permitted by applicable law — for any or all loss of real assets, whether partial or total,
          arising from or relating to use of this application. This includes, without limitation, losses caused by
          wallet compromise or leakage of any kind, including leaked, phished, stolen, or exposed private keys,
          seed phrases, or credentials; smart-contract bugs or exploits; market movement; transaction errors;
          network failures; or any other cause whatsoever. By using LiberSwap you accept these risks entirely and
          release the developers from liability for such losses to the fullest extent permitted by law.
        </p>
      </section>
    </div>
  )
}
