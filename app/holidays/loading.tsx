export default function Loading() {
  return (
    <div className="app" aria-busy="true">
      <div className="sidebar" aria-hidden="true" />
      <div className="content-col">
        <main role="status" aria-label="Loading">
          <div className="skeleton sk-title" />
          <div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton sk-tile" />)}</div>
          <div className="skeleton sk-panel" />
          <span className="sr-only">Loading…</span>
        </main>
      </div>
    </div>
  );
}
