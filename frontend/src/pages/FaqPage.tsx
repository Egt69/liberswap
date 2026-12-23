import { FAQ_GROUPS, FaqAccordion } from '../components/Faq'

export default function FaqPage() {
  return (
    <section className="faq-page" aria-label="Frequently asked questions">
      <h1 className="faq-title">Frequently asked questions</h1>
      <p className="muted faq-intro">
        What LiberSwap and Liber Wallet are, how to start, and how the wallet works. Click a
        question to see the answer.
      </p>
      {FAQ_GROUPS.map((group) => (
        <div key={group.title} className="faq-group">
          <h2 className="faq-group-title">{group.title}</h2>
          <FaqAccordion items={group.items} />
        </div>
      ))}
    </section>
  )
}
