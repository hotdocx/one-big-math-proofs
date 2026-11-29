import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registry, originalPackageEnvironment } from "./registry.mjs";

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
