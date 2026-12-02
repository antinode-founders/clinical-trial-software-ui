// Copies the API definition from the backend repository and records which commit it came from.
// The copy is never edited here: change the backend's proto/, then sync.
//
//   npm run sync-proto                      # from ../clinical-trial-software-backend
//   BACKEND_DIR=/path/to/backend npm run sync-proto
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const backend = resolve(process.env.BACKEND_DIR ?? "../clinical-trial-software-backend");
const git = (...args) => execFileSync("git", ["-C", backend, ...args], { encoding: "utf8" }).trim();
const commit = git("rev-parse", "HEAD");
const dirty = git("status", "--porcelain", "--", "proto") !== "";

rmSync("proto", { recursive: true, force: true });
cpSync(resolve(backend, "proto"), "proto", { recursive: true });
writeFileSync(
  "proto/SOURCE",
  `antinode-founders/clinical-trial-software-backend ${commit}${dirty ? " (with uncommitted changes)" : ""}\n`,
);
console.log(`proto/ synced from ${commit.slice(0, 7)}${dirty ? " with uncommitted changes" : ""}`);
