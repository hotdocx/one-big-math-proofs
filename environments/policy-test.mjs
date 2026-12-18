import { verifierFor } from "./node.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { comparisonEnvironment, registry, originalPackageEnvironment, requireEnvironment } from "./registry.mjs";

const base=fileURLToPath(new URL("./",import.meta.url)), root=mkdtempSync(join(tmpdir(),"obm-policy-"));
try {
  for(const state of ["archived","quarantined","active"]){
    const dir=join(root,state);cpSync(base,dir,{recursive:true});
    const copy=structuredClone(registry), item=copy.environments.find(e=>e.id===originalPackageEnvironment);
    item.status=state;writeFileSync(join(dir,"registry.json"),JSON.stringify(copy));
    const {checkedLock,readObject}=await import(pathToFileURL(join(dir,"node.mjs")));
    if(state==="active")assert.equal(checkedLock(item.id,"submission").id,item.id);
    else assert.throws(()=>checkedLock(item.id,"submission"));
    if(state==="quarantined")assert.throws(()=>checkedLock(item.id));
    else assert.equal(checkedLock(item.id).id,item.id);
    const path=join(dir,"objects",item.lock.kernel.node+".cjs");writeFileSync(path,Buffer.concat([readFileSync(path),Buffer.from(" ")]));
    assert.throws(()=>readObject(item.lock.kernel.node,"cjs"),/digest check/);
  }
  console.log("Archive retirement, quarantine, independent rollback and corrupt object controls passed.");
} finally {rmSync(root,{recursive:true,force:true});}

// A replacement is only a comparison. It cannot reopen an assigned lock.
for (const item of registry.environments.filter(e => e.recheckEnvironment)) {
  assert.equal(item.status, "quarantined");
  assert.throws(() => requireEnvironment(item.id), /quarantined/);
  assert.throws(() => requireEnvironment(item.id, "submission"), /quarantined/);
  assert.throws(() => comparisonEnvironment({ ...item, recheckEnvironment: item.id }), /quarantined/);
  assert.throws(() => comparisonEnvironment({ ...item, recheckEnvironment: undefined }), /quarantined/);
  assert.throws(() => comparisonEnvironment({ ...item, lock: { ...item.lock, policy: "other" } }), /compatible/);
  const replacement = comparisonEnvironment(item);
  assert.equal(replacement.id, item.recheckEnvironment);
  assert.equal(replacement.lock.policy, item.lock.policy);
}

// The families agree at reflexivity. A nonconstant one cannot be converted
// to a constant family at a variable loop simply because their bases agree.
const prefix = "import Init.Nat\nnamespace Check\n";
const variable = "Eq.rec X x (fun z _ => x = z) rfl x p";
const constant = "Eq.rec X x (fun _ _ => x = x) rfl x p";
for (const item of registry.environments.filter(e => e.status === "active")) {
  const compare = verifierFor(item.id, "submission");
  for (const [rhs, expected] of [[variable, true], [constant, false]]) {
    const claim = " loop (X : Type) (x : X) (p : x = x) : " + variable + " = " + rhs;
    const result = compare(prefix + "axiom" + claim + "\nend Check\n", prefix + "theorem" + claim + " := rfl\nend Check\n");
    assert.equal(result.ok, expected, item.label);
    if (expected) assert.deepEqual(result.targetTheoremsVerified, ["Check.loop"]);
    else assert(result.violations.some(v => v.code === "PARSE_OR_ELAB_ERROR" && /UNIFICATION_MISMATCH/.test(v.message)));
  }
}
console.log("Independent comparison, submission isolation and path-induction controls passed.");
