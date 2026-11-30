import { readFile, writeFile } from "node:fs/promises";
import { spawnSync,execFileSync } from "node:child_process";
import { createHash,createHmac } from "node:crypto";
import { join,resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifierFor } from "../../environments/node.mjs";
const self=fileURLToPath(import.meta.url);
const base="https://lastrevision-app.happywater-1696ca45.eastus2.azurecontainerapps.io/api/one-big-math/v1/";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha=b=>createHash("sha256").update(b).digest("hex");
const json=v=>JSON.stringify(v,null,2)+"\n";
const cmd=process.argv[2];
if(cmd==="check-one"){
  let input="";for await(const part of process.stdin)input+=part;
  const unit=JSON.parse(input);
  const result=verifierFor(unit.task.environmentId,"submission")(unit.source,unit.source);
  const ok=!result.ok && !result.targetTheoremsVerified.length && result.violations.length===1 && result.violations[0].code==="AXIOM_TAINTED" && result.violations[0].declName===unit.task.declaration;
  process.stdout.write(JSON.stringify({ok,message:ok?"":("Expected one frozen axiom named "+unit.task.declaration+". "+result.violations.map(v=>v.code+" "+(v.declName??"")).join(", ")).slice(0,1700)}));
}else{
  const repo=JSON.parse(await readFile("lab-repository.json","utf8"));
  if(repo.name!==process.env.GITHUB_REPOSITORY || String(repo.id)!==process.env.GITHUB_REPOSITORY_ID || process.env.GITHUB_REF!=="refs/heads/"+repo.branch || !process.env.RUNNER_TEMP)throw Error("Run on the enrolled default branch.");
  const staged=join(process.env.RUNNER_TEMP,"obm-source-admission.json");
  if(cmd==="qualify"){
    const r=await fetch(base+"source-projects?queue="+repo.id,{redirect:"error",signal:AbortSignal.timeout(35000)});if(!r.ok)throw Error("Source queue returned "+r.status);
    const {units}=await r.json(),qualified=[],declined=[];
    if(!Array.isArray(units)||units.length>8)throw Error("Invalid admission batch.");
    for(const u of units){
      const id="src-"+String(u.id).replaceAll("-","");
      if(!uuid.test(u.id)||u.task.id!==id||u.task.file!==id||u.task.sourceUnit!==u.id||(!repo.coordinator&&!repo.missions.includes(u.task.mission))||
         !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(u.task.mission)||typeof u.source!=="string"||Buffer.byteLength(u.source)>65536||sha(u.source)!==u.sha256)throw Error("Unexpected source packet.");
      const child=spawnSync(process.execPath,["--max-old-space-size=512","--permission","--allow-fs-read="+resolve("."),self,"check-one"],{input:JSON.stringify(u),encoding:"utf8",timeout:65000,maxBuffer:100000,env:{LANG:"C.UTF-8"}});
      if(child.error?.code==="ETIMEDOUT"){declined.push({id:u.id,sha:u.sha256,message:"Qualification exceeded the 65-second admission budget. Split the declaration into smaller units and propose it again."});continue;}
      if(child.error||child.status!==0){console.warn("Qualification interrupted for",u.id);continue;}
      const out=JSON.parse(child.stdout);if(out.ok)qualified.push(u);else declined.push({id:u.id,sha:u.sha256,message:out.message});
    }
    await writeFile(staged,json({qualified,declined}),{mode:0o600});console.log(qualified.length,"qualified,",declined.length,"need correction");
  }else if(cmd==="publish"){
    const {qualified,declined}=JSON.parse(await readFile(staged,"utf8"));
    for(const problem of declined){
      const key=process.env.OBM_GITHUB_WEBHOOK_SECRET;if(!/^[a-f0-9]{64}$/.test(key??""))throw Error("Repository signature unavailable.");
      const body=JSON.stringify(problem),stamp=String(Date.now()),signature=createHmac("sha256",Buffer.from(key,"hex")).update("one-big-math/source-qualification/v1\n"+stamp+"\n"+body).digest("hex");
      const resp=await fetch(base+"source-qualification",{method:"POST",headers:{"content-type":"application/json","x-obm-timestamp":stamp,"x-obm-signature":signature,"x-obm-repository-id":String(repo.id)},body,redirect:"error",signal:AbortSignal.timeout(30000)});if(!resp.ok)throw Error("Source qualification response "+resp.status);
    }
    if(!qualified.length)process.exit(0);
    const token=process.env.GH_TOKEN;if(!token)throw Error("The repository admission permission is unavailable.");
    const api=async(path,method="GET",payload)=>{
      const res=await fetch("https://api.github.com/repos/"+repo.name+path,{method,redirect:"error",headers:{authorization:"Bearer "+token,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28"},body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(30000)});
      if(!res.ok)throw Object.assign(Error("Repository API returned "+res.status),{status:res.status});return res.json();
    };
    const identity=await api("");if(identity.id!==repo.id||identity.default_branch!==repo.branch)throw Error("The enrolled repository identity changed.");
    let commit;
    for(let attempt=0;attempt<4;attempt++){
      const head=(await api("/git/ref/heads/"+repo.branch)).object.sha,parent=await api("/git/commits/"+head);
      const entries=[];
      for(const u of qualified){
        const dir="missions/"+u.task.id+"/";
        // Only ordinary data paths, derived from a validated UUID and an enrolled mission, can enter the commit.
        const records=[[dir+"tasks.json",json({version:1,tasks:[u.task]})],[dir+"targets/"+u.task.mission+"/"+u.task.file+".en",u.source],[dir+"source.json",json(u.provenance)]];
        for(const [path,content] of records){
          try{const prior=await api("/contents/"+path+"?ref="+head);if(prior.type!=="file"||Buffer.from(prior.content,"base64").toString("utf8")!==content)throw Error("A frozen repository path already contains different data.");}
          catch(e){if(e.status!==404)throw e;entries.push({path,mode:"100644",type:"blob",content});}
        }
      }
      if(!entries.length){commit=head;break;}
      const tree=await api("/git/trees","POST",{base_tree:parent.tree.sha,tree:entries});
      const next=await api("/git/commits","POST",{message:"Admit peer-reviewed arXiv formalization targets",tree:tree.sha,parents:[head]});
      try{await api("/git/refs/heads/"+repo.branch,"PATCH",{sha:next.sha,force:false});commit=next.sha;break;}
      catch(e){if(attempt===3||![409,422].includes(e.status))throw e;}
    }
    if(!/^[0-9a-f]{40}$/.test(commit??""))throw Error("Repository admission did not return an exact commit.");
    // GITHUB_TOKEN commits do not start push workflows. Dispatch the normal signed publisher explicitly.
    execFileSync("gh",["workflow","run","publish-missions.yml","--repo",repo.name,"--ref",repo.branch,"-f","source_units="+qualified.map(u=>u.id).join(","),"-f","source_commit="+commit],{stdio:["ignore","pipe","pipe"],timeout:45000});
    console.log("Admitted",qualified.length,"source targets in",commit);
  }else throw Error("Choose qualify or publish.");
}
