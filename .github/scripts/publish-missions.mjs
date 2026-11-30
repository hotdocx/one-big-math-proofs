import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { verifierFor } from "../../environments/node.mjs";
import { originalPackageEnvironment, findEnvironment } from "../../environments/registry.mjs";
import { join, posix } from "node:path";

const upstream=JSON.parse(await readFile(new URL("../../lab-repository.json",import.meta.url),"utf8"));
const head = process.env.GITHUB_SHA;
const sha = process.env.OBM_SOURCE_COMMIT || head;
const rawUnits=process.env.OBM_SOURCE_UNITS??"";
const units=rawUnits?rawUnits.split(","):[];
if(Boolean(units.length)!==Boolean(process.env.OBM_SOURCE_COMMIT)||units.length>8||
  units.some(id=>!(/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/).test(id))||new Set(units).size!==units.length)throw Error("Invalid source-admission selection.");

if (!/^[a-f0-9]{40}$/.test(sha) || process.env.GITHUB_REPOSITORY_ID !== String(upstream.id) ||
    process.env.GITHUB_REPOSITORY?.toLowerCase() !== upstream.name || process.env.GITHUB_REF !== "refs/heads/"+upstream.branch || !process.env.RUNNER_TEMP) {
  throw new Error("A reviewed commit of the One Big Math proof repository is required.");
}
const directory = join(process.env.RUNNER_TEMP, "one-big-math-manifests-" + sha);
const git = (...args) => execFileSync("git", args, { maxBuffer: 8_000_000 });
if(units.length)git("merge-base","--is-ancestor",sha,head);
const ordinary = (path, max) => {
  const row = git("ls-tree", sha, "--", path).toString("utf8").trim().split("\t");
  if (row[1] !== path || !/^100644 blob [0-9a-f]{40}$/.test(row[0])) throw new Error("Expected a regular Git blob at " + path);
  const hash = row[0].split(" ")[2];
  if (Number(git("cat-file", "-s", hash)) > max) throw new Error("Oversize publication input at " + path);
  return new TextDecoder("utf-8", { fatal: true }).decode(git("cat-file", "blob", hash));
};
const id = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
if (process.argv[2] === "qualify") {
  const verifiers = new Map();
  const paths = units.length?units.map(id=>"missions/src-"+id.replaceAll("-","")+"/tasks.json"):git("ls-tree", "--name-only", "-r", sha, "--", "tasks.json", "missions").toString("utf8").split("\n")
    .filter(path => path === "tasks.json" || /^missions\/[a-z0-9-]+\/tasks\.json$/.test(path)).sort((a,b) => (a === "tasks.json" ? -1 : b === "tasks.json" ? 1 : a.localeCompare(b)));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const [index,path] of paths.entries()) {
    const manifest = JSON.parse(ordinary(path, 1_000_000));
    if (manifest.version !== 1 || !Array.isArray(manifest.tasks) || manifest.tasks.length > 512) throw new Error("Invalid mission manifest.");
    const targets = {};
    for (const task of manifest.tasks) {
      if (!id.test(task.mission) || !id.test(task.file)) throw new Error("Invalid target path.");
      const relative = task.mission + "/" + task.file + ".en";
      const statement = ordinary(posix.join(posix.dirname(path), "targets", relative), 65_536);
      const environment = findEnvironment(task.environmentId ?? originalPackageEnvironment);
      if (!environment) throw new Error("Unknown task environment: " + task.id);
      if (environment.status === "active") {
        if (!verifiers.has(environment.id)) verifiers.set(environment.id, verifierFor(environment.id, "submission"));
        const result = verifiers.get(environment.id)(statement, statement);
        if (result.ok || result.targetTheoremsVerified.length || result.violations.length !== 1 ||
            result.violations[0].code !== "AXIOM_TAINTED" || result.violations[0].declName !== task.declaration) throw new Error("Frozen target failed qualification: " + task.id);
      }
      targets[relative] = statement;
    }
    const payload = JSON.stringify({ kind: "reviewed-manifest", repository: upstream.name, repositoryId: upstream.id,
      commit: sha, environments: [...new Set(manifest.tasks.map(task => task.environmentId ?? originalPackageEnvironment))], manifest, targets });
    if (Buffer.byteLength(payload) > 4_000_000) throw new Error("Split this mission manifest into smaller files.");
    await writeFile(join(directory, String(index).padStart(6, "0") + ".json"), payload, { mode: 0o600 });
    console.log("Qualified", path, manifest.tasks.length, "targets");
  }
} else if (process.argv[2] === "deliver") {
  const key = process.env.OBM_GITHUB_WEBHOOK_SECRET;
  if (!/^[0-9a-f]{64}$/.test(key ?? "")) throw new Error("Mission publication is not configured.");
  for (const name of (await readdir(directory)).sort()) {
    const body = await readFile(join(directory, name), "utf8");
    const stamp = String(Date.now());
    const mac = createHmac("sha256", Buffer.from(key, "hex")).update("one-big-math/manifest/v1\n" + stamp + "\n" + body).digest("hex");
    const response = await fetch("https://lastrevision-app.happywater-1696ca45.eastus2.azurecontainerapps.io/api/one-big-math/v1/manifest",
      { method: "POST", headers: { "content-type": "application/json", "x-obm-timestamp": stamp, "x-obm-signature": mac, "x-obm-repository-id":String(upstream.id) }, body, signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error("Mission publication returned HTTP " + response.status);
    const result = await response.json();
    if (result.commit !== sha) throw new Error("Publication acknowledgement did not match the checked commit.");
    console.log("Published reviewed commit", sha, result.tasks, "tasks,", result.papers, "papers");
  }
} else throw new Error("Choose qualify or deliver.");
