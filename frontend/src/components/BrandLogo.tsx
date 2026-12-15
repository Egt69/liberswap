export default function BrandLogo({
  className = '',
  alt = 'LiberSwap',
}: {
  className?: string
  alt?: string
}) {
  return (
    <span className={`brand-logo-wrap ${className}`}>
      <img className="logo-for-dark" src="/liber-swap-dark.png" alt={alt} />
      <img className="logo-for-light" src="/liber-swap-light.png" alt={alt} aria-hidden="true" />
    </span>
  )
}
