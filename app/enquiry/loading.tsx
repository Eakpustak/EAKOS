// The root loading.tsx draws the signed-in shell (sidebar). This public route must not.
export default function Loading() {
  return (
    <main role="status" aria-label="Loading" style={{ maxWidth: "32rem", margin: "4rem auto", padding: "0 1rem" }}>
      <div className="skeleton" style={{ height: "2rem", width: "12rem", marginBottom: "1.5rem" }} />
      <div className="skeleton" style={{ height: "16rem" }} />
      <span className="sr-only">Loading…</span>
    </main>
  );
}
