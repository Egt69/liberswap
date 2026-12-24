import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export interface FaqItem {
  question: string
  answer: ReactNode
  featured?: boolean
}

export interface FaqGroup {
  title: string
  items: FaqItem[]
}

export const FAQ_GROUPS: FaqGroup[] = [
  {
    title: 'Getting to know LiberSwap',
    items: [
      {
        question: 'What is LiberSwap?',
        featured: true,
        answer: (
          <p>
            LiberSwap is a DeFi app running on QMS Testnet. In one place you can swap tokens,
            provide liquidity, launch a token, and mint LiberUSD, a testnet stablecoin. It is
            built to be used with Liber Wallet, the built-in wallet described below.
          </p>
        ),
      },
      {
        question: 'What is Liber Wallet?',
        featured: true,
        answer: (
          <p>
            Liber Wallet is the built-in wallet of LiberSwap. It is a non-custodial smart-account
            wallet: your keys stay in your browser, encrypted with your password, and no server
            ever holds them. Its special feature is <b>one phrase, two addresses</b> — explained
            below.
          </p>
        ),
      },
      {
        question: 'What is the difference between LiberSwap and Liber Wallet?',
        answer: (
          <p>
            LiberSwap is the exchange and DeFi app. Liber Wallet is the wallet you use inside it.
            Think of LiberSwap as the market, and Liber Wallet as your account and keys for that
            market. You do not need a browser extension or any other wallet to use LiberSwap.
          </p>
        ),
      },
      {
        question: 'Is this mainnet or testnet? Are the tokens worth anything?',
        featured: true,
        answer: (
          <p>
            This is <b>testnet only</b>. LiberSwap runs on QMS Testnet (chain ID 19480). Testnet
            tokens have no real value, prices shown come from a mock testnet feed, and the
            contracts are not audited. <b>Never use real funds.</b> The point of the testnet is to
            try everything safely and help us find bugs before any mainnet launch.
          </p>
        ),
      },
      {
        question: 'What can I do on LiberSwap?',
        answer: (
          <ul>
            <li>Swap tokens on the DEX</li>
            <li>Add or remove liquidity and earn testnet swap fees</li>
            <li>Launch your own testnet token</li>
            <li>Mint and repay LiberUSD, the testnet stablecoin</li>
            <li>Claim free testnet tokens from the faucet</li>
            <li>
              Send, receive, and manage tokens in Liber Wallet, including QR payments and batched
              actions like approve + swap in one go
            </li>
          </ul>
        ),
      },
    ],
  },
  {
    title: 'Getting started',
    items: [
      {
        question: 'How do I start from zero?',
        featured: true,
        answer: (
          <ol>
            <li>
              <b>Create your wallet.</b> Open Liber Wallet, create a wallet, set a strong password,
              and write down your 24-word recovery phrase on paper. Never share it with anyone.
            </li>
            <li>
              <b>Get testnet tokens.</b> Claim native QMS from the official QMS faucet to your{' '}
              <b>owner address</b>, not the smart account: the faucet sends with a fixed gas limit
              that is too low for contract accounts, so claims to the smart account fail. Then use{' '}
              <b>Move to smart account</b> in Liber Wallet to move the excess over, keeping about
              0.05 QMS on the owner for gas.
            </li>
            <li>
              <b>Make your first swap.</b> Pick a pair on the DEX, enter an amount, review the
              details, and confirm. That is it.
            </li>
          </ol>
        ),
      },
      {
        question: 'Why do I have two addresses? Which one do I fund?',
        featured: true,
        answer: (
          <>
            <p>
              This is the main idea of Liber Wallet: <b>one phrase, two addresses.</b>
            </p>
            <ul>
              <li>
                Your <b>smart account</b> is where your assets live. It is a contract account, and
                it only moves funds when your signatures are valid.
              </li>
              <li>
                Your <b>owner address</b> is the helper that submits transactions and pays gas up
                front. The smart account repays it automatically.
              </li>
            </ul>
            <p>
              So: keep your tokens in the smart account, and keep a small QMS float (about 0.05
              QMS) in the owner address for gas. Both addresses come from the same recovery
              phrase, so there is only one phrase to back up.
            </p>
          </>
        ),
      },
      {
        question: 'How much QMS does my owner address need?',
        answer: (
          <p>
            About <b>0.05 QMS</b> is a good float. The owner pays gas first and the smart account
            repays it, so the float mostly sustains itself. If the owner runs dry, transactions
            will fail even if your smart account has plenty of balance — top the owner up from the
            faucet or from your smart account. Claim native QMS from the official QMS faucet to
            the owner address, because claims to the smart account fail on the faucet's fixed gas
            limit; afterwards, <b>Move to smart account</b> in Liber Wallet moves everything above
            the float to your smart account.
          </p>
        ),
      },
      {
        question: 'What happens if I lose my recovery phrase?',
        answer: (
          <p>
            Nobody can recover it for you — not us, not QMS, not anyone. Your phrase is the only
            key to both addresses. Write it down on paper, store it somewhere safe and offline,
            and never type it into any website that asks for it, including one that looks like
            LiberSwap. We will never ask for your phrase.
          </p>
        ),
      },
      {
        question: 'I forgot my wallet password. What now?',
        answer: (
          <p>
            Your password only unlocks the encrypted copy of your wallet in this browser. If you
            forget it, you can restore the wallet with your 24-word recovery phrase and set a new
            password. Without the phrase, there is no way back in.
          </p>
        ),
      },
    ],
  },
  {
    title: 'How Liber Wallet works',
    items: [
      {
        question: 'What does "One phrase. Two addresses." actually mean?',
        answer: (
          <p>
            One 24-word recovery phrase creates two linked addresses: an owner address that submits
            transactions and pays gas, and a smart account that holds your assets. Normal wallets
            give you one address that does everything. Liber Wallet splits the jobs: the account
            holding your money never needs to be the one paying gas, and you still only back up one
            phrase.
          </p>
        ),
      },
      {
        question: 'What is a smart account? How is it different from a normal wallet?',
        answer: (
          <p>
            A normal wallet address is controlled directly by one private key. A smart account is a
            contract on-chain that holds your assets and checks signatures before moving anything.
            Liber Wallet&apos;s smart account follows the ERC-4337 standard and checks{' '}
            <b>two</b> signatures before acting, which is where the post-quantum part comes in.
          </p>
        ),
      },
      {
        question: 'What is the hybrid post-quantum signature? Is it safe?',
        answer: (
          <>
            <p>
              Every action from your smart account needs two signatures: a classic ECDSA signature
              (the kind all Ethereum-style chains use today) <b>and</b> an ML-DSA-44 signature, a
              post-quantum signature scheme standardized by NIST (FIPS 204) designed to resist
              future quantum computers. Both must be valid, so an attacker would have to break both.
            </p>
            <p>
              Honest limits: this is <b>experimental</b>. The correct claim is &quot;experimental
              hybrid post-quantum signature authorization for smart accounts on QMS Testnet.&quot;
              Liber Wallet is not a finished quantum-safe product, it has not been audited, and it
              runs on testnet only. That is exactly why it is on testnet: to be tested in the open.
            </p>
          </>
        ),
      },
      {
        question: 'What is key rotation? Does my address change?',
        answer: (
          <p>
            Key rotation lets you replace the keys that control your smart account, for example if
            you think a key may have been exposed. Your smart account address{' '}
            <b>stays the same</b>, so your assets and history do not move. Rotation has a 1-hour
            timelock before it can be finalized, which gives you a window to react if someone else
            started it. After rotating, keep using the same recovery phrase — the wallet derives
            the new keys from it.
          </p>
        ),
      },
      {
        question: 'Why did my transaction fail even though my balance is enough?',
        answer: (
          <p>
            The most common reason: your <b>owner address ran out of gas float</b>. Your smart
            account may hold plenty of tokens, but the owner submits the transaction and pays gas
            first. Top up the owner with a little QMS (about 0.05) and try again. Other possible
            reasons are shown in the error message, and the wallet now explains them in plain
            language with a retry option.
          </p>
        ),
      },
      {
        question: 'Where are my keys stored? Can LiberSwap access my funds?',
        answer: (
          <p>
            Your keys are generated and stored only in your browser, encrypted with your password
            (AES-256-GCM). There is no LiberSwap server holding keys, no bundler, and no backend
            that can move your funds. If this website disappeared tomorrow, your recovery phrase
            would still restore both addresses.
          </p>
        ),
      },
      {
        question: 'Do I need a browser extension or another wallet?',
        answer: (
          <p>
            No. Liber Wallet works inside the LiberSwap website. A browser-extension version is on
            the roadmap, so other dApps could connect to Liber Wallet in the future, but today
            everything works in the page.
          </p>
        ),
      },
    ],
  },
  {
    title: 'Safety and honest limits',
    items: [
      {
        question: 'Is LiberSwap audited?',
        answer: (
          <p>
            Not yet. The code is public on GitHub, we run our own reviews and fix what we find, and
            an external security review is part of the roadmap before mainnet. Until then: testnet
            only, never real funds.
          </p>
        ),
      },
      {
        question: 'Where do the prices and liquidity numbers come from?',
        answer: (
          <p>
            From a mock testnet price feed that the team manages for testing. That is why numbers
            are labeled &quot;(testnet mock)&quot; — they are for exercising the app, not real
            market data, and they should not be quoted as real liquidity or prices. A production
            oracle design is part of the roadmap.
          </p>
        ),
      },
      {
        question: 'I found a bug. Where do I report it?',
        answer: (
          <p>
            Please tell us in the LiberSwap Discord rooms (#liber-swap for the DEX, #liber-wallet
            for the wallet) or on X at @CryptoYef. Screenshots and the transaction hash help a lot.
            Finding bugs now, on testnet, is exactly what this phase is for.
          </p>
        ),
      },
      {
        question: 'Is there an airdrop or reward for using LiberSwap?',
        answer: (
          <p>
            No airdrop has been announced. Testnet tokens have no value and using LiberSwap does
            not promise any future reward. If that ever changes, it will be announced on our
            official channels first — beware of anyone promising otherwise.
          </p>
        ),
      },
    ],
  },
]

export const HOME_FAQ: FaqItem[] = FAQ_GROUPS.flatMap((group) =>
  group.items.filter((item) => item.featured),
)

export function FaqAccordion({ items, spotlight = false }: { items: FaqItem[]; spotlight?: boolean }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const baseId = useId()

  return (
    <div className="faq-list">
      {items.map((item, i) => {
        const open = openIndex === i
        const buttonId = `${baseId}-q-${i}`
        const panelId = `${baseId}-a-${i}`
        return (
          <div key={item.question} className={`faq-item${open ? ' open' : ''}${spotlight ? ' spotlight' : ''}`}>
            <h3 className="faq-question">
              <button
                type="button"
                id={buttonId}
                className="faq-toggle"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setOpenIndex(open ? null : i)}
              >
                <span>{item.question}</span>
                <ChevronDown size={16} className="faq-chevron" aria-hidden="true" />
              </button>
            </h3>
            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              className="faq-answer-wrap"
              aria-hidden={!open}
            >
              <div className="faq-answer-inner">
                <div className="faq-answer">{item.answer}</div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
