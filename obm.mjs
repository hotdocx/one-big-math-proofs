#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const [command, ...args] = process.argv.slice(2);

function origin() {
  const url = new URL(process.env.OBM_API_BASE || "");
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("OBM_API_BASE must be an HTTPS origin or local development address.");
  }
  return url.origin;
}

async function request(path, { body, authenticated = true } = {}) {
  const token = process.env.OBM_TOKEN;
  if (authenticated && !/^obm_[A-Za-z0-9_-]{43}$/.test(token ?? "")) throw new Error("Set OBM_TOKEN to your issued lab credential.");
  const response = await fetch(`${origin()}/api/one-big-math/v1/${path}`, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(authenticated ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const message = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(message?.error ?? `Lab API returned HTTP ${response.status}.`);
  return message;
}

async function execute() {
  if (command === "tasks" && args.length === 0) return request("tasks", { authenticated: false });
  if (command === "mine" && args.length === 0) return request("leases");
  if (command === "status" && args.length === 0) return request("submissions");
  if (command === "claim" && args.length === 1) return request("leases", { body: { action: "claim", taskId: args[0] } });
  if (command === "next" && args.length === 0) {
    const { tasks } = await request("tasks", { authenticated: false });
    const task = tasks.find(({ status }) => status === "available");
    if (!task) throw new Error("There are no available tasks.");
    return request("leases", { body: { action: "claim", taskId: task.id } });
  }
  if ((command === "beat" || command === "release") && args.length === 1) {
    return request("leases", { body: { action: command === "beat" ? "heartbeat" : "release", leaseId: args[0] } });
  }
  if (command === "submit" && args.length === 2 && /^\d+$/.test(args[1])) {
    return request("submissions", { body: { leaseId: args[0], pullRequest: Number(args[1]) } });
  }
  if (command === "check" && args.length === 2) {
    const require = createRequire(import.meta.url);
    const { createVerifier } = await import("@hotdocx/endash-kernel");
    const [statement, candidate, library] = await Promise.all([
      readFile(args[0], "utf8"), readFile(args[1], "utf8"), readFile(require.resolve("@hotdocx/endash-stdlib/walking-end.json"), "utf8"),
    ]);
    const report = createVerifier(library)(statement, candidate);
    if (!report.ok) process.exitCode = 1;
    return report;
  }
  throw new Error("Usage: node obm.mjs tasks | next | mine | claim <task> | beat <lease> | release <lease> | check <target.en> <proof.en> | submit <lease> <pr> | status");
}

execute().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => {
  console.error(error instanceof Error ? error.message : "The lab command failed.");
  process.exitCode = 1;
});
