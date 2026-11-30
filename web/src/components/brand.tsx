export function Brand() {
  return (
    <div className="row" style={{ gap: 10 }}>
      <div
        aria-hidden="true"
        style={{
          width: 32,
          height: 32,
          borderRadius: 8,
          background: "var(--accent)",
          color: "#fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontWeight: 700,
          fontSize: 15,
        }}
      >
        M
      </div>
      <div style={{ fontSize: 16, fontWeight: 600 }}>Macor Listing</div>
    </div>
  );
}
