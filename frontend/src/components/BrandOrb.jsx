// Render the AgentDo mark as a lightweight layered CSS orb.
export default function BrandOrb({ size = 'small' }) {
  return <span className={`brand-orb brand-orb--${size}`} aria-hidden="true">
    <span className="brand-orb__core" />
    <span className="brand-orb__ring" />
  </span>;
}
