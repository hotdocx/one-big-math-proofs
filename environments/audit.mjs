import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { checkedLock, readObject, replayReceipt } from "./node.mjs";
import { canonical } from "./canonical.mjs";
import { registry } from "./registry.mjs";

const [records, candidate, part = "1/1"] = process.argv.slice(2);
if (!records || !/^\d+\/\d+$/.test(part)) throw new Error("Usage: audit.mjs path/to/records [candidate-env | original] [partition/total]");
const [index,total] = part.split("/").map(Number);
if (index < 1 || index > total || total > 256) throw new Error("Invalid partition");
const ids = new Set();
for (const environment of registry.environments) {
  if (ids.has(environment.id)) throw new Error("Duplicate environment in registry."); ids.add(environment.id);
  if (createHash("sha256").update(canonical(environment.lock)).digest("hex") !== environment.id.slice(4)) throw new Error("Altered lock");
  const {kernel,stdlib,kind} = environment.lock;
  for (const artifact of [kernel,stdlib]) if (artifact.tarball) {
    const bytes = readObject(artifact.tarball,"tgz");
    if ("sha512-"+createHash("sha512").update(bytes).digest("base64") !== artifact.integrity) throw new Error("Package integrity mismatch.");
  }
  readObject(kernel.node,kind === "legacy-cli" ? "cjs.gz" : "cjs");
  readObject(stdlib.sha256,kind === "legacy-cli" ? "json.gz" : "json");
  if (kernel.browser) readObject(kernel.browser,"mjs");
}
checkedLock(registry.defaultEnvironment,"submission");
if (candidate && candidate !== "original") checkedLock(candidate);
const seen = new Map(); let failed = false;
const folders = [records, join(records, "all")].filter(existsSync);
for (const folder of folders) for (const file of readdirSync(folder).filter(n=>/^snapshot-[a-f0-9]{64}\.json$/.test(n)).sort()) {
  const source=readFileSync(join(folder,file));
  if (createHash("sha256").update(source).digest("hex")!==file.slice(9,-5)) throw new Error("Snapshot digest mismatch: "+file);
  const snapshot=JSON.parse(source);
  for (const evidence of Object.values(snapshot.catalog.evidence)) {
    const id=evidence.receipt.id;
    if (createHash("sha256").update(id).digest().readUInt32BE()%total !== index-1) continue;
    const hash=createHash("sha256").update(canonical(evidence)).digest("hex");
    if (seen.has(id)) { if (seen.get(id)!==hash) throw new Error("Conflicting historical evidence for "+id); continue; }
    seen.set(id,hash);
    try {
      const out=replayReceipt(evidence,candidate==="original" ? undefined : candidate);
      console.log(JSON.stringify(out));
      if ((!candidate || candidate==="original" || out.originalEnvironment) && !out.ok) failed=true;
    } catch(error) {
      console.log(JSON.stringify({receipt:id,environment:candidate??"original",status:"unavailable",message:error.message}));
      if (!candidate || candidate==="original") failed=true;
    }
  }
}
console.log(JSON.stringify({receipts:seen.size,partition:part,archiveVerified:true}));
if (failed) process.exitCode=1;
