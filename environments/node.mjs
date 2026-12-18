import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { canonical } from "./canonical.mjs";
import { comparisonEnvironment, objectName, receiptEnvironment, requireEnvironment } from "./registry.mjs";

export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const directory = fileURLToPath(new URL("./",import.meta.url));
const require = createRequire(import.meta.url);
export function readObject(hash,ext) {
  const data = readFileSync(join(directory,objectName(hash,ext)));
  const raw = ext.endsWith(".gz") ? gunzipSync(data) : data;
  if (sha256(raw) !== hash) throw new Error("Archived " + ext + " failed its digest check.");
  return raw;
}
export function checkedLock(id,purpose) {
  const environment = requireEnvironment(id,purpose);
  if (id !== "env-" + sha256(canonical(environment.lock))) throw new Error("The verification environment lock has changed.");
  return environment;
}

function legacyVerifier(lock) {
  const cli = readObject(lock.kernel.node,"cjs.gz");
  const library = readObject(lock.stdlib.sha256,"json.gz");
  return (statement,proof) => {
    const dir = mkdtempSync(join(tmpdir(),"obm-legacy-"));
    try {
      const target = join(dir,"target.en"), solution = join(dir,"candidate.en");
      const dist = join(dir,"dist"); mkdirSync(dist);
      writeFileSync(join(dist,"endash-cli.cjs"),cli); writeFileSync(join(dist,lock.stdlib.file),library);
      writeFileSync(target,statement); writeFileSync(solution,proof);
      const result = spawnSync(process.execPath,[join(dist,"endash-cli.cjs"),"compare-challenge",target,solution,"--json"],{
        cwd:dir,encoding:"utf8",timeout:90_000,maxBuffer:3_000_000,env:{LANG:"C.UTF-8",PATH:process.env.PATH},
      });
      if (result.error || ![0,1].includes(result.status)) throw new Error("The archived CLI could not finish the comparison.");
      return JSON.parse(result.stdout);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  };
}
export function verifierFor(id,purpose="replay") {
  const {lock}=checkedLock(id,purpose);
  if (lock.kind === "legacy-cli") return legacyVerifier(lock);
  readObject(lock.kernel.node,"cjs");
  const {createVerifier} = require(join(directory,objectName(lock.kernel.node,"cjs")));
  return createVerifier(readObject(lock.stdlib.sha256,"json").toString("utf8"));
}
export function replayReceipt(evidence,candidate) {
  const {receipt,statement,proof}=evidence;
  if (receipt.schema !== "one-big-math.proof-receipt.v1" || receipt.verdict !== "accepted" ||
      sha256(statement)!==receipt.statement.sha256 || sha256(proof)!==receipt.proof.sha256)
    throw new Error("The evidence does not match the receipt.");
  const original = receiptEnvironment(receipt.verifier,receipt.policy);
  if ("env-" + sha256(canonical(original.lock)) !== original.id) throw new Error("The original receipt lock has changed.");
  const environment = checkedLock(candidate ?? comparisonEnvironment(original).id);
  if (environment.lock.policy !== receipt.policy) throw new Error("The comparison policy differs from the original.");

  const report = verifierFor(environment.id)(statement,proof);
  const got = new Set(report.targetTheoremsVerified);
  return { receipt:receipt.id, original:original.id, originalStatus:original.status,
    comparison:environment.id === original.id ? "original" : "independent", environment:environment.id, originalEnvironment:environment.id===original.id,
    ok:report.ok && got.size===receipt.declarations.length && receipt.declarations.every(name=>got.has(name)), declarations:report.targetTheoremsVerified, violations:report.violations };
}
