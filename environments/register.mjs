// Maintainer command. Registration archives immutable bytes; promotion is a separate reviewed registry change.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { canonical } from "./canonical.mjs";

const directory = fileURLToPath(new URL("./", import.meta.url));
const registryFile = join(directory, "registry.json");
const reg = existsSync(registryFile) ? JSON.parse(readFileSync(registryFile, "utf8")) : { schema: 1, defaultEnvironment: "", environments: [] };
const digest = (bytes, algorithm = "sha256", encoding = "hex") => createHash(algorithm).update(bytes).digest(encoding);
function store(bytes, extension, compress = false) {
  const hash = digest(bytes);
  const file = join(directory, "objects", hash + "." + extension + (compress ? ".gz" : ""));
  mkdirSync(join(directory, "objects"), { recursive: true });
  const encoded = compress ? gzipSync(bytes, { level: 9 }) : bytes;
  if (existsSync(file)) {
    if (!readFileSync(file).equals(encoded)) throw new Error("An immutable archive object differs: " + hash);
  } else writeFileSync(file, encoded, { flag: "wx" });
  return hash;
}
const [kind, ...args] = process.argv.slice(2);
const policy = "exact-statement-no-axioms-v1";
let lock, label;
if (kind === "npm" && args.length === 3) {
  const [kv, lv, bundle] = args;
  const exact = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/;
  if (![kv,lv].every(v => exact.test(v)) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(bundle)) throw new Error("Use exact versions and a bundle name.");
  const dir = mkdtempSync(join(tmpdir(), "obm-release-"));
  try {
    async function pack(name, version) {
      const response = await fetch("https://registry.npmjs.org/" + name.replace("/", "%2F"), {headers:{"cache-control":"no-cache"}});
      if (!response.ok) throw new Error("Cannot read public npm metadata for " + name);
      const dist = (await response.json()).versions?.[version]?.dist;
      if (!dist || new URL(dist.tarball).origin !== "https://registry.npmjs.org") throw new Error("Unpublished or unexpected npm distribution");
      let file = await fetch(dist.tarball, {redirect:"error"});
      if (file.status === 404) {
        const fresh = new URL(dist.tarball);
        fresh.searchParams.set("integrity",dist.integrity);
        file = await fetch(fresh,{redirect:"error",headers:{"cache-control":"no-cache"}});
      }
      if (!file.ok) throw new Error("Cannot read npm tarball " + name + "@" + version);
      const bytes = Buffer.from(await file.arrayBuffer());
      if (dist.integrity !== "sha512-" + digest(bytes,"sha512","base64")) throw new Error("npm release integrity mismatch");
      const tar = join(dir, name.split("/").at(-1) + ".tgz"); writeFileSync(tar, bytes);
      const member = file => execFileSync("tar", ["-xOzf",tar,"package/"+file], { maxBuffer: 64*1024*1024 });
      const manifest = JSON.parse(member("package.json"));
      if (manifest.name !== name || manifest.version !== version) throw new Error("Package identity mismatch");
      return { info: { name, version, tarball: store(bytes,"tgz"), integrity: dist.integrity }, member };
    }
    const [kernel, stdlib] = await Promise.all([pack("@hotdocx/endash-kernel",kv), pack("@hotdocx/endash-stdlib",lv)]);
    const manifest = JSON.parse(stdlib.member("manifest.json")), part = manifest.bundles?.[bundle];
    if (manifest.version !== lv || manifest.kernel?.version !== kv || manifest.kernel?.name !== kernel.info.name || !part ||
        !/^[a-z0-9-]+\.json$/.test(part.file)) throw new Error("Stdlib manifest does not declare this combination.");
    const sha = store(stdlib.member(part.file),"json");
    if (sha !== part.sha256) throw new Error("Selected bundle digest mismatch");
    lock = { schema: 1, kind, policy, kernel: { ...kernel.info, node: store(kernel.member("index.cjs"),"cjs"), browser: store(kernel.member("index.mjs"),"mjs") },
      stdlib: { ...stdlib.info, bundle, file: part.file, sha256: sha, format: manifest.format, modules: part.modules } };
    label = bundle + " · " + kv + " / " + lv;
  } finally { rmSync(dir,{recursive:true,force:true}); }
} else if (kind === "legacy" && args.length === 3) {
  const [receiptPath, cli, library] = args;
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8")), kernel = readFileSync(cli), snapshot = readFileSync(library);
  if (receipt.policy !== policy || digest(kernel) !== receipt.verifier.executable.sha256 || digest(snapshot) !== receipt.verifier.library.sha256) throw new Error("Original receipt pins differ");
  lock = { schema: 1, kind: "legacy-cli", policy,
    kernel: { name: "endash-cli", version: receipt.verifier.version, node: store(kernel,"cjs",true) },
    stdlib: { name: "endash-stdlib-snapshot", version: receipt.verifier.version, bundle: "original-core", file: "stdlib-core-snapshot.json", sha256: store(snapshot,"json",true), format:"original-cli" } };
  label = "Original experimental CLI";
} else throw new Error("Usage: register.mjs npm KERNEL_VERSION STDLIB_VERSION BUNDLE | legacy RECEIPT CLI LIBRARY");
const id = "env-" + digest(canonical(lock));
if (!reg.environments.some(e => e.id === id)) {
  reg.environments.push({ id, label, status: "archived", lock });
  writeFileSync(registryFile, JSON.stringify(reg,null,2)+"\n");
}
console.log(id);
