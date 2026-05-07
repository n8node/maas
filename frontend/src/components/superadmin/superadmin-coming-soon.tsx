export function SuperadminComingSoon({
  title,
  description,
  bullets,
}: {
  title: string;
  description: string;
  bullets: string[];
}) {
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-[15px] font-medium text-ink">{title}</h1>
      <p className="mt-1 text-[13px] text-muted">{description}</p>
      <div className="mt-6 rounded-[12px] border border-border bg-bg p-5">
        <p className="text-[10px] font-medium uppercase tracking-wide text-subtle">Planned scope</p>
        <ul className="mt-3 list-inside list-disc space-y-2 text-[13px] text-muted">
          {bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
