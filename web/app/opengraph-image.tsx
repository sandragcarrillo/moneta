import { ImageResponse } from "next/og";

export const alt = "Moneta: your own AI investment team";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80, background: "#121417", color: "#F2F2EE" }}>
        <div style={{ display: "flex", fontSize: 34, color: "#B6F25A" }}>Moneta</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 86, lineHeight: 1.02, letterSpacing: -3 }}>Get your own investment team.</div>
          <div style={{ display: "flex", marginTop: 28, fontSize: 32, color: "#A3A6A0" }}>
            AI advisors debate every move. An agent trades on Uniswap v4 inside limits your vault enforces.
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 26, color: "#7C807A" }}>Ethereum Sepolia · Hedera testnet</div>
      </div>
    ),
    size,
  );
}
