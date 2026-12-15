# Cloudflare edge protection

LiberSwap is a static frontend. It has no application server to put a CAPTCHA in front of, and every public page can be cached at the edge. Cloudflare therefore protects the site at the DNS/proxy layer, not inside React.

Two things are important:

- Cloudflare Bot Fight Mode, WAF managed rules, and rate limiting are account/zone settings. They cannot be enabled from this repository alone.
- A client-side CAPTCHA in the Faucet page would not stop a bot from calling the faucet contract directly. The on-chain 6-hour cooldown is the real faucet limit; Turnstile only makes sense with a server-side verifier or a relayer.

## Option A — host on Cloudflare Pages (recommended while Vercel is paused)

Cloudflare Pages puts the site behind Cloudflare's edge and gives it a free `*.pages.dev` hostname. DDoS mitigation and TLS are automatic.

1. Push the repository to GitHub (or use a direct-upload build).
2. In Cloudflare, open **Workers & Pages → Create → Pages → Connect to Git**.
3. Choose the repository, set the **root directory** to the repository root, and use:
   - Build command: `npm --prefix frontend ci --include=dev && npm --prefix frontend run build`
   - Build output directory: `frontend/dist`
   - Node version: 22.12+ or 24 (Vite 8 requirement)
4. Deploy. `frontend/public/_redirects` provides the SPA fallback, so refreshing `/market/<pair>` does not 404.
5. `frontend/public/_headers` adds `nosniff`, frame denial, a strict referrer policy, and HSTS. A CSP is intentionally omitted because wallet extensions and RPC endpoints would need a carefully tested allowlist.
6. Add a custom domain under **Custom domains** when a domain is available.

The `pages.dev` hostname already benefits from Cloudflare's baseline DDoS protection. WAF and Bot Fight Mode below need a custom domain on the zone.

## Option B — Cloudflare in front of Vercel

Use this if the Vercel deployment stays the primary host.

1. Add the domain to Cloudflare and change the registrar nameservers to the ones Cloudflare provides.
2. In Cloudflare DNS, create a `CNAME` for the app hostname pointing to the Vercel target (normally `cname.vercel-dns.com`), with the proxy status **Proxied** (orange cloud).
3. In Vercel, add the same custom domain and complete its verification.
4. In Cloudflare **SSL/TLS**, use **Full (strict)**. Do not use Flexible.
5. Turn on **Always Use HTTPS** and set the minimum TLS version to 1.2 or newer.
6. Security settings:
   - Enable **Bot Fight Mode** (free plan) or Super Bot Fight Mode (paid).
   - Enable the Cloudflare **Managed Ruleset** in WAF.
   - Add a rate-limiting rule for HTML navigation, for example 60 requests per minute per IP, action **Managed Challenge**.
   - Keep a stricter rule for any future `/api/*` route.
7. Caching:
   - Cache `/assets/*` for a long time; Vite fingerprints these files.
   - Do **not** cache `/index.html` or SPA routes, otherwise a new deployment can serve stale HTML.
8. Test the site and wallet connection after the proxy is active. Keep the Vercel deployment available as a fallback while DNS propagates.

## Option C — Turnstile for the Faucet

Turnstile is useful only if a server verifies the token before it releases something. LiberSwap currently has no backend, so a Turnstile widget in the browser would be cosmetic and bypassable.

If faucet abuse becomes a real problem, the correct design is:

1. A small Cloudflare Worker holds a Turnstile secret and verifies the token server-side.
2. The Worker rate-limits by IP and wallet address.
3. The Worker either sponsors a faucet transaction or returns a short-lived signed authorization that the faucet contract accepts.
4. The existing on-chain cooldown remains as the last line of defense.

Do not put a Turnstile secret or any private key in the frontend or in `VITE_*` variables.

## What still cannot be protected

- Direct calls to the public QMS RPC and QMSScan API happen from the user's browser. Cloudflare can protect the LiberSwap hostname, not those third-party endpoints.
- The contracts are public. A bot can bypass the UI and call them directly. On-chain limits, not Cloudflare, are the final control.
- Wallet extensions and WalletConnect make a strict Content-Security-Policy risky. Add a CSP only after testing every wallet flow.

## Access needed to activate this

To finish the setup from this machine, the operator needs:

- the domain name and Cloudflare zone;
- a Cloudflare account with permission to edit DNS, WAF, and Pages;
- if automation is desired, a scoped API token supplied through the environment, never pasted into chat or committed.

Until a domain and account access exist, the repository is ready but the edge rules are not active.
