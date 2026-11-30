import { REQUIRED_SCOPES } from "@/lib/types";

export function ScopeChecklist({ missing }: { missing: string[] }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      {REQUIRED_SCOPES.map(({ scope, why }) => {
        const ok = !missing.includes(scope);
        return (
          <li key={scope} style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 700, color: ok ? "var(--success)" : "var(--danger)", width: 14 }}>{ok ? "✓" : "✕"}</span>
            <span className="sr-only">{ok ? "Đạt" : "Thiếu"}</span>
            <code>{scope}</code>
            <span className={ok ? "xs muted" : "xs"} style={ok ? undefined : { color: "var(--danger)" }}>
              {ok ? why : `Thiếu: không ${why} được`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
