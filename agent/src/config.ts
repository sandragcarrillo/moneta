import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config as loadEnv } from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");
export const AGENT_DIR = path.resolve(here, "..");
export const ENV_FILE = path.join(ROOT, ".env");
loadEnv({ path: ENV_FILE, quiet: true });

export type Network = "hedera-testnet" | "sepolia";
export const NETWORK = (process.env.MONETA_NETWORK ?? "hedera-testnet") as Network;

export interface Deployment {
  chainId: number;
  poolManager: `0x${string}`;
  identityRegistry: `0x${string}`;
  hook: `0x${string}`;
  vault: `0x${string}`;
  agentId: number;
  mUSD: `0x${string}`;
  mHBAR: `0x${string}`;
  token0: `0x${string}`;
  token1: `0x${string}`;
}

export const deployment: Deployment = JSON.parse(
  readFileSync(path.join(ROOT, "contracts/deployments", `${NETWORK}.json`), "utf8"),
);

export const DECIMALS = { mUSD: 6, mHBAR: 8 } as const;
export const POOL = { fee: 0x800000, tickSpacing: 60 } as const; // dynamic fee flag

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} in ${ENV_FILE}`);
  return v;
}

/** Appends or replaces KEY=value in the root .env (never logs the value). */
export function saveEnv(key: string, value: string) {
  const lines = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8").split("\n") : [];
  const idx = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (idx >= 0) lines[idx] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
  writeFileSync(ENV_FILE, lines.join("\n"), { mode: 0o600 });
  process.env[key] = value;
}

export const STATE_DIR = path.join(AGENT_DIR, "state");
