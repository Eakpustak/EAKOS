/** Stand-ins for sections that stream in after the main content (P3). Hidden from assistive tech, sized like what they replace. */
export function TileSkeletons({ count }: { count: number }) {
  return <>{Array.from({ length: count }, (_, i) => <div key={i} className="skeleton sk-tile" aria-hidden="true" />)}</>;
}

export function PanelSkeleton({ heading = true }: { heading?: boolean }) {
  return (
    <div className="section" aria-hidden="true">
      {heading && <div className="skeleton sk-head" />}
      <div className="skeleton sk-panel m-0" />
    </div>
  );
}
