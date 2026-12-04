/** Live HBAR/USD from Hedera's own network exchange rate (mirror node). No API key. */
export async function hbarUsdFromMirror(): Promise<{ usdPerHbar: number; source: string; expiresAt: string }> {
  const res = await fetch("https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate");
  if (!res.ok) throw new Error(`mirror node ${res.status}`);
  const j = (await res.json()) as {
    current_rate: { cent_equivalent: number; hbar_equivalent: number; expiration_time: number };
  };
  const r = j.current_rate;
  return {
    usdPerHbar: r.cent_equivalent / r.hbar_equivalent / 100,
    source: "Hedera mirror node /network/exchangerate",
    expiresAt: new Date(r.expiration_time * 1000).toISOString(),
  };
}

/** HBAR/USD at several points back in time, from the same mirror node endpoint (rates update hourly). */
export async function hbarHistory(hoursBack = [1, 6, 24, 72, 168]) {
  const now = Math.floor(Date.now() / 1000);
  return Promise.all(
    hoursBack.map(async (h) => {
      const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/network/exchangerate?timestamp=lte:${now - h * 3600}`);
      if (!res.ok) throw new Error(`mirror node ${res.status}`);
      const r = ((await res.json()) as any).current_rate;
      return { hoursAgo: h, usdPerHbar: r.cent_equivalent / r.hbar_equivalent / 100 };
    }),
  );
}
