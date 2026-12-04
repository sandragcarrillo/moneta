// The owner's hired team and its tier, per network: state/<network>/team.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { STATE_DIR } from "./config.js";
import { ALL_ADVISORS, POLICIES, type AdvisorRole, type ProfileName } from "./profile.js";
import type { Tier } from "./pricing.js";

export type Pace = "calm" | "normal" | "active";
export interface Team {
  advisors: AdvisorRole[];
  tier: Tier;
  pace: Pace;
}

const file = () => path.join(STATE_DIR, "team.json");

export function readTeam(profile: ProfileName): Team {
  const fallback: Team = { advisors: POLICIES[profile].advisors, tier: "standard", pace: "normal" };
  const saved: Partial<Team> | AdvisorRole[] | null = existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : null;
  const team: Team = Array.isArray(saved) ? { ...fallback, advisors: saved } : { ...fallback, ...(saved ?? {}) };
  const env = process.env.MONETA_TEAM;
  if (env) team.advisors = env === "all" ? ALL_ADVISORS : (env.split(",") as AdvisorRole[]);
  if (process.env.MONETA_TIER) team.tier = process.env.MONETA_TIER as Tier;
  return team;
}

export function writeTeam(team: Team) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(file(), JSON.stringify(team, null, 2));
}
