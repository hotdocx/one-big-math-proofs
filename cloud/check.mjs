// Run from an owned cloud workspace. Every byte required for this check is in the captured program.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
const basename=decodeURIComponent(new URL(import.meta.url).pathname).split("/").at(-1);
const prefix=basename.slice(0,-"check.mjs".length);
const read = name => readFileSync(new URL("./"+prefix+name,import.meta.url));
const sha = data => createHash("sha256").update(data).digest("hex");
const config = JSON.parse(read("environment.json"));
function load(parts, hash) {
  if (!Array.isArray(parts) || !parts.length || parts.some(name=>!/^part-[a-z]+-\d+\.b64$/.test(name))) throw new Error("Invalid toolchain parts.");
  const bytes=gunzipSync(Buffer.from(parts.map(name=>read(name).toString("utf8")).join(""),"base64"));
  if (sha(bytes)!==hash) throw new Error("Toolchain integrity check failed.");
  return bytes;
}
const target=read("target.en"), proof=read("proof.en");
if (sha(target)!==config.statementSha256 || proof.length>65536) throw new Error("The target pin or proof size differs.");
const kernel=load(config.kernelParts,config.kernelHash),library=load(config.libraryParts,config.libraryHash);
const {createVerifier}=await import("data:text/javascript;base64,"+kernel.toString("base64"));
const report=createVerifier(library.toString("utf8"))(target.toString("utf8"),proof.toString("utf8"));
const ok=report.ok && report.targetTheoremsVerified.length===1 && report.targetTheoremsVerified[0]===config.declaration;
console.log(JSON.stringify({ok,environmentId:config.environmentId,proofSha256:sha(proof),declarations:report.targetTheoremsVerified,
  violations:report.violations.map(v=>v.code).slice(0,8)}));
if(!ok)process.exitCode=1;
