// The state Moneta starts from in a fresh volume: the first agent's profile and history, the fleet, the ENS resolvers.
//   npm run seed      copies the local state into agent/seed (commit it before deploying)
//   restoreSeed()     the server copies agent/seed into an empty MONETA_STATE on boot
import { cpSync, existsSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AGENT_DIR, STATE_ROOT } from "./config.js";

const SEED = path.join(AGENT_DIR, "seed");

export function restoreSeed() {
  if (!existsSync(SEED)) return false;
  // A fresh volume is not quite empty: ext4 leaves lost+found. MONETA_RESEED=1 overwrites the state once, on purpose.
  const reseed = process.env.MONETA_RESEED === "1";
  const used = existsSync(STATE_ROOT) && readdirSync(STATE_ROOT).some((f) => f !== "lost+found");
  if (used && !reseed) return false;
  mkdirSync(STATE_ROOT, { recursive: true });
  cpSync(SEED, STATE_ROOT, { recursive: true, force: true });
  console.log(`state ${reseed ? "overwritten" : "restored"} from agent/seed into ${STATE_ROOT}`);
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  rmSync(SEED, { recursive: true, force: true });
  // Caches and old vault folders are left behind: they rebuild themselves.
  cpSync(STATE_ROOT, SEED, { recursive: true, filter: (src) => !/(news\.json|vault-v1)$/.test(src) });
  console.log(`seed saved from ${STATE_ROOT} into agent/seed`);
}
