export default function Spinner({ label = "Loading" }) {
  return (
    <div role="status" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, padding: 32, color: "var(--ink-2)", fontSize: 14 }}>
      <span className="spinner-border" aria-hidden="true" />
      <span>{label}…</span>
    </div>
  );
}
