import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CroliLocalPlugin, _internal } from "../index.mjs";
import { parseConnection } from "../src/connection.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

assert.equal(pkg.name, "magpie-croli-free");
assert.match(pkg.main, /index\.mjs$/);
assert.ok(pkg.keywords.includes("magpie-plugin"));
assert.ok(pkg.keywords.includes("provider"));
assert.ok(pkg.magpie?.name?.includes("Croli"));
assert.match(pkg.magpie?.icon ?? "", /^https:\/\//);
assert.ok(fs.statSync(path.join(root, "croli-icon.svg")).size > 500);

const sample = parseConnection(
  "http://127.0.0.1:18616/r/checkroute/v1 | check-key-123456",
);
assert.equal(sample.apiKey, "check-key-123456");

const plugin = await CroliLocalPlugin({}, {
  env: {},
  fetchImpl: async () => ({ ok: false, status: 503, async json() { return {}; } }),
});
const cfg = {};
plugin.config(cfg);
assert.equal(cfg.provider[_internal.PROVIDER].api, _internal.DEFAULT_BASE);
assert.ok(Object.keys(cfg.provider[_internal.PROVIDER].models).length > 0);
assert.equal(typeof plugin.auth.checkin, "function");
assert.equal(typeof plugin.auth.action, "function");

function files(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(file));
    else out.push(file);
  }
  return out;
}

for (const file of files(root)) {
  const stat = fs.statSync(file);
  if (stat.size > 2 * 1024 * 1024) continue;
  const text = fs.readFileSync(file, "utf8");
  assert.doesNotMatch(
    text,
    /\b[A-Fa-f0-9]{64}\b/,
    `possible live local credential in ${path.relative(root, file)}`,
  );
}

console.log("croli-free plugin check: OK");
