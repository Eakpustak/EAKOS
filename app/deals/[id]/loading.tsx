export default function Loading() {
  return (
    <div className="app" aria-busy="true">
      <div className="sidebar" aria-hidden="true" />
      <div className="content-col">
        <main role="status" aria-label="Loading">
          <div className="skeleton" style={{ height: "2rem", width: "16rem", marginBottom: "1rem" }} />
          <div className="skeleton" style={{ height: "2rem", width: "28rem", maxWidth: "100%", marginBottom: "1.5rem" }} />
          <div className="skeleton" style={{ height: "14rem" }} />
          <span className="sr-only">Loading…</span>
        </main>
      </div>
    </div>
  );
}
