import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = [
  "compose",
  "--project-name",
  "walltaker",
  "--env-file",
  ".env.example",
];

for (const envFile of [".env", "walltaker.env"]) {
  if (existsSync(path.join(root, envFile))) {
    args.push("--env-file", envFile);
  }
}

args.push("-f", "docker-compose.yml", "up", "-d", "--no-deps", "database", "redis");
const result = spawnSync("docker", args, { cwd: root, stdio: "inherit", shell: false });
process.exit(result.status ?? 1);
