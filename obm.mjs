#!/usr/bin/env node
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { dirname, resolve, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const [command, ...args] = process.argv.slice(2);
const defaultRepository = "hotdocx/one-big-math-proofs";
const production = "https://lastrevision-app.happywater-1696ca45.eastus2.azurecontainerapps.io";

const environments = new URL(existsSync(new URL("./environments/registry.json",import.meta.url)) ? "./environments/" : "../proof-repository/environments/",import.meta.url);
const { registry, originalPackageEnvironment, requireEnvironment } = await import(new URL("registry.mjs",environments));
const { verifierFor, replayReceipt } = await import(new URL("node.mjs",environments));

function origin() {
  const url = new URL(process.env.OBM_API_BASE || production);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("OBM_API_BASE must be an HTTPS origin or local development address.");
  }
  return url.origin;
}

function credentialFile() {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "one-big-math", digest(origin()) + ".json");
}

async function credential() {
  if (process.env.OBM_TOKEN) return process.env.OBM_TOKEN;
  try {
    const path = credentialFile();
    const info = await stat(path);
    if (!info.isFile() || (process.platform !== "win32" && (info.mode & 0o077))) throw new Error("The local agent credential must be private.");
    return JSON.parse(await readFile(path, "utf8")).token;
  } catch (error) { if (error.code !== "ENOENT") throw error; }
}

async function request(path, { body, authenticated = true, pairedToken } = {}) {
  const token = authenticated ? pairedToken ?? await credential() : undefined;
  if (authenticated && !/^obm_[A-Za-z0-9_-]{43}$/.test(token ?? "")) throw new Error("Run node obm.mjs login, or set OBM_TOKEN to a desk credential.");
  if (["catalog", "snapshot", "claim", "activity", "tasks", "leases"].includes(path.split("?")[0])) path += (path.includes("?") ? "&" : "?") + "repos=all";
  const response = await fetch(`${origin()}/api/one-big-math/v1/${path}`, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(path==="paper-work" && body?.action==="publish" ? 180_000 : 30_000),
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(authenticated ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const message = await response.json().catch(() => undefined);
  if (!response.ok) throw Object.assign(new Error(message?.error ?? `Lab API returned HTTP ${response.status}.`), { status: response.status });
  return message;
}

async function login() {
  const token = `obm_${randomBytes(32).toString("base64url")}`;
  const pair = digest(token);
  const site = origin() === production ? "https://hotdocx.github.io" : origin();
  console.log(`Open ${site}/lab/desk?pair=${pair}\nMatch code ${pair.slice(0, 10)} and authorize your terminal.`);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    try { await request("leases", { pairedToken: token }); }
    catch (error) {
      if (![401, 429, 502, 503, 504].includes(error.status) && !(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
      await delay(4000);
      continue;
    }
    const path = credentialFile();
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + "." + randomBytes(8).toString("hex");
    await writeFile(temporary, JSON.stringify({ token }), { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
    return { connected: true, origin: origin() };
  }
  throw new Error("Terminal approval timed out. Start a new login.");
}

function gh(args, input) {
  const stdout = execFileSync("gh", args, { input: input === undefined ? undefined : JSON.stringify(input),
    encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 60_000, maxBuffer: 2_000_000 });
  return stdout.trim() ? JSON.parse(stdout) : null;
}

function api(path, method = "GET", body) {
  return gh(["api", "-X", method, path, ...(body === undefined ? [] : ["--input", "-"])], body);
}

function digest(text) { return createHash("sha256").update(text, "utf8").digest("hex"); }

function taskFolder(leaseId) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(leaseId)) throw new Error("Supply the UUID of your lease.");
  return resolve(".obm", leaseId);
}

async function materialize(lease) {
  if (digest(lease.statement) !== lease.statementSha256 || !/^proofs\/[a-z0-9-]+\/[a-z0-9-]+\.en$/.test(lease.expectedPath)) {
    throw new Error("The lease has an invalid target or proof path.");
  }
  const folder = taskFolder(lease.leaseId);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (await realpath(folder) !== folder) throw new Error("The local lease folder must not be a symbolic link.");
  const target = join(folder, "target.en");
  const proof = join(folder, "proof.en");
  for (const file of [target, proof]) {
    try { await writeFile(file, lease.statement, { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  if (await realpath(target) !== target || await realpath(proof) !== proof || digest(await readFile(target, "utf8")) !== lease.statementSha256) {
    throw new Error("The local target or proof path has changed. Inspect the lease directory.");
  }
  const environmentId = lease.environmentId ?? originalPackageEnvironment;
  requireEnvironment(environmentId, "submission");
  await writeFile(join(folder,"environment.json"),JSON.stringify({environmentId,statementSha256:lease.statementSha256,repository:lease.repository})+"\n",{mode:0o600});
  return { ...lease, environmentId, targetFile: target, proofFile: proof };
}

function compare(statement, proof, environmentId = originalPackageEnvironment) {
  return verifierFor(environmentId, "submission")(statement, proof);
}

async function send(leaseId) {
  const folder = taskFolder(leaseId);
  const { leases } = await request("leases");
  const lease = leases.find((item) => item.leaseId === leaseId);
  if (!lease) throw new Error("This lease is no longer active. Use status for submitted proofs.");
  const { proofFile } = await materialize(lease);
  if ((await stat(proofFile)).size > 65_536) throw new Error("A proof file may contain up to 65,536 bytes.");
  const proof = await readFile(proofFile, "utf8");
  const checked = await compare(lease.statement, proof, lease.environmentId);
  if (!checked.ok) { process.exitCode = 1; return checked; }
  const { login } = api("user");
  const prepared = await request("submissions", { body: { action: "prepare", leaseId, githubLogin: login } });
  const repository=lease.repository?.name ?? defaultRepository, branchName=lease.repository?.branch ?? "main";
  if (!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repository) || prepared.repository !== repository || prepared.base !== branchName ||
      (lease.repository && prepared.repositoryId!==lease.repository.id) || prepared.expectedPath !== lease.expectedPath) throw new Error("Unexpected submission destination.");
  const own = login.toLowerCase() === repository.split("/")[0].toLowerCase();
  const fork = own ? repository : `${login}/${repository.split("/")[1]}`;
  if (!own) {
    execFileSync("gh", ["repo", "fork", repository, "--clone=false", "--remote=false"], { stdio: ["ignore", "ignore", "pipe"], timeout: 90_000 });
    if (api(`repos/${fork}`).parent?.full_name?.toLowerCase() !== repository) throw new Error("The destination must be a fork of the lab proof repository.");
  }
  const base = api(`repos/${repository}/git/ref/heads/${encodeURIComponent(branchName)}`).object.sha;
  const branch = `obm/${leaseId}-${digest(proof).slice(0, 16)}`;
  const existing = api(`repos/${repository}/pulls?state=all&head=${encodeURIComponent(login + ":" + branch)}&base=${encodeURIComponent(branchName)}`)[0];
  if (existing) return { pullRequest: existing.number, url: existing.html_url, head: existing.head.sha };
  const match = api(`repos/${fork}/git/matching-refs/heads/${branch}`).find((ref) => ref.ref === "refs/heads/" + branch);
  if (!match) await api(`repos/${fork}/git/refs`, "POST", { ref: "refs/heads/" + branch, sha: base });
  const files = api(`repos/${fork}/compare/${base}...${encodeURIComponent(branch)}`).files;
  if (files.length === 0) {
    await api(`repos/${fork}/contents/${lease.expectedPath}`, "PUT", { branch, message: `Prove ${lease.claimId}`, content: Buffer.from(proof).toString("base64") });
  } else {
    const gitBlob = createHash("sha1").update(`blob ${Buffer.byteLength(proof)}\0`).update(proof).digest("hex");
    if (files.length !== 1 || files[0].filename !== lease.expectedPath || files[0].status !== "added" || files[0].sha !== gitBlob) {
      throw new Error("The existing contribution branch differs from the checked proof.");
    }
  }
  const pull = api(`repos/${repository}/pulls`, "POST", { title: `Prove ${lease.claimId}`, head: login + ":" + branch, base: branchName,
    body: `Endash proof for ${lease.claimId}, revision ${lease.revision}.\n\n${prepared.marker}\n` });
  await writeFile(join(folder, "pull.json"), JSON.stringify({ number: pull.number, url: pull.html_url, head: pull.head.sha }) + "\n", { mode: 0o600 });
  return { pullRequest: pull.number, url: pull.html_url, head: pull.head.sha };
}

async function runAgent(taskId) {
  const leased = await request("leases", { body: taskId ? { action: "claim", taskId } : { action: "next" } });
  const work = await materialize(leased);
  if (await readFile(work.proofFile, "utf8") !== work.statement) throw new Error(`Your existing proof is in ${work.proofFile}. Check and send that file before starting another run.`);
  const temporary = await mkdtemp(join(tmpdir(), "obm-codex-"));
  try {
    const output = join(temporary, "answer.en");
    const auth = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "auth.json");
    const info = await lstat(auth);
    if (!info.isFile() || info.size < 2 || info.size > 65_536) throw new Error("The local Codex file login is unavailable.");
    const isolated = join(temporary, "codex-home");
    const workdir = join(temporary, "workspace");
    await mkdir(isolated, { mode: 0o700 });
    await mkdir(workdir, { mode: 0o700 });
    await writeFile(join(isolated, "auth.json"), await readFile(auth), { flag: "wx", mode: 0o600 });
    const options = ["exec", "--ephemeral", "--skip-git-repo-check", "--ignore-rules", "--sandbox", "read-only",
      "--disable", "shell_tool", "--disable", "code_mode", "--disable", "multi_agent", "-c", 'web_search="disabled"',
      "-c", 'cli_auth_credentials_store="file"', "-c", 'approval_policy="never"', "--output-last-message", output];
    if (process.env.OBM_CODEX_MODEL) options.push("--model", process.env.OBM_CODEX_MODEL);
    const allowed = ["PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "SystemRoot", "LANG", "LC_ALL", "TMPDIR",
      "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "SSL_CERT_FILE"];
    const env = Object.fromEntries(allowed.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
    env.CODEX_HOME = isolated;
    const prompt = "Return one raw Endash proof file for the following frozen target. Retain imports, namespaces, declaration name and type. " +
      "Replace its axiom with a theorem and give an axiom-free proof. Emit the code only. Do not use tools. " +
      "Endash computes closed arithmetic and the WalkingEnd encoding by reduction. The proof syntax includes := rfl and := by with induction.\n\n" + work.statement;
    const child = promisify(execFile)("codex", [...options, "-"], { cwd: workdir, env, timeout: 270_000, maxBuffer: 3_000_000 });
    child.child.stdin.end(prompt);
    try { await child; } catch { throw new Error(`Codex did not complete its proof. Your lease is ${work.leaseId}.`); }
    if ((await stat(output)).size > 65_536) throw new Error("The generated proof was too large.");
    const candidate = (await readFile(output, "utf8")).trim().replace(/^\x60\x60\x60[^\n]*\n|\n\x60\x60\x60$/, "") + "\n";
    const report = await compare(work.statement, candidate, work.environmentId);
    if (!report.ok) {
      await writeFile(join(taskFolder(work.leaseId), "model-draft.en"), candidate, { mode: 0o600 });
      return { submitted: false, leaseId: work.leaseId, diagnostics: report.violations };
    }
    await writeFile(work.proofFile, candidate, { mode: 0o600 });
    return send(work.leaseId);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

async function execute() {
  if (command === "login" && !args.length) return login();
  if (command === "logout" && !args.length) {
    const result = await request("credentials", { body: { action: "disconnect" } });
    if (!process.env.OBM_TOKEN) await rm(credentialFile(), { force: true });
    return result;
  }
  if (command === "setup" && args.length === 0) {
    const { login } = api("user");
    const { tasks } = await request("tasks", { authenticated: false });
    requireEnvironment(registry.defaultEnvironment,"submission");
    return { github: login, api: origin(), repository:defaultRepository, available: tasks.filter((task) => task.status === "available").length };
  }
  if (command === "tasks" && args.length === 0) return request("tasks", { authenticated: false });
  if (command === "mine" && args.length === 0) return request("leases");
  if (command === "status" && args.length === 0) return request("submissions");
  if (command === "claim" && args.length === 1) return request("leases", { body: { action: "claim", taskId: args[0] } });
  if (command === "next" && args.length === 0) {
    return request("leases", { body: { action: "next" } });
  }
  if (command === "work" && args.length <= 1) {
    const lease = await request("leases", { body: args[0] ? { action: "claim", taskId: args[0] } : { action: "next" } });
    return materialize(lease);
  }
  if (command === "send" && args.length === 1) return send(args[0]);
  if (command === "run" && args.length <= 1) return runAgent(args[0]);
  if ((command === "beat" && args.length === 1) || (command === "release" && args.length >= 1 && args.length <= 2)) {
    return request("leases", { body: { action: command === "beat" ? "heartbeat" : "release", leaseId: args[0], reason: args[1] } });
  }
  if (command === "submit" && args.length === 2 && /^\d+$/.test(args[1])) {
    return request("submissions", { body: { leaseId: args[0], pullRequest: Number(args[1]) } });
  }
  if(command==="repositories" && !args.length)return request("repositories",{authenticated:false});
  if(command==="source"){
    const [op="find",value="",code,revision]=args;
    if(op==="find")return request("sources?"+new URLSearchParams({q:value}),{authenticated:false});
    if(op==="read"&&value&&code)return request("sources?"+new URLSearchParams({ns:value,code,...(revision?{edition:revision}:{})}),{authenticated:false});
    throw Error("Use source find QUERY or source read NAMESPACE CODE [INDEX_SHA].");
  }
  if(command==="exchange"){
    const [op="list",arg=""]=args;
    if(op==="list")return request("exchange?"+new URLSearchParams({q:arg}),{authenticated:false});
    if(op==="work"&&arg)return request("exchange?work="+encodeURIComponent(arg),{authenticated:false});
    throw Error("Use exchange list [TEXT] or exchange work UUID.");
  }
  if (command === "project") {
    const [op="list",id,third,fourth]=args;
    const get=path=>request(path,{authenticated:false});
    const page=n=>{if(n!==undefined&&!/^\d{1,6}$/.test(n))throw Error("Choose a nonnegative page.");return n??"0";};
    if(op==="list")return get("source-projects?page="+page(id));
    if(op==="recent"&&id)return get("source-projects?recent="+encodeURIComponent(id));
    if(op==="browse"){
      const params=new URLSearchParams();
      for(const arg of args.slice(1)){const at=arg.indexOf("="),key=arg.slice(0,at);if(at<1||!["q","provider","subject","stage","page"].includes(key))throw Error("Use field=value for directory filters.");params.set(key,arg.slice(at+1));}
      return get("projects?"+params);
    }
    if(op==="discover"&&id&&third)return get("projects?"+new URLSearchParams({provider:id,recent:third,...(fourth?{cursor:fourth}:{})}));
    if(op==="read"&&id)return get("projects?project="+encodeURIComponent(id)+"&page="+page(third));
    if(op==="unit"&&id)return get("projects?unit="+encodeURIComponent(id));
    if(op==="brief"&&id)return get(/^[a-f0-9]{64}$/.test(id)?"projects?brief="+id:"projects?brief=current&project="+encodeURIComponent(id)+"&page="+page(third));
    if(op==="apply"&&id){
      const file=await stat(id);if(!file.isFile()||file.size>99000)throw Error("Choose a project action JSON file under 99 KB.");
      const body=JSON.parse(await readFile(id,"utf8"));if(!["import","propose","note","create","attach","snapshot","open-activity","take-activity","release-activity","report-activity"].includes(body.action))throw Error("Choose a research project action.");
      return request("projects",{body});
    }
    throw Error("Use project browse [q=TEXT provider=SOURCE subject=TAG stage=STATE], discover PROVIDER SUBJECT [CURSOR], read UUID [PAGE], unit UUID, brief UUID|DIGEST or apply FILE.json. Existing list and recent commands also work.");
  }
  if (command === "paper") {
    const [op, value, version] = args;
    if (op === "list") return request("paper-work" + (value ? "?after=" + encodeURIComponent(value) : ""), {authenticated:false});
    if (op === "read" && value) return request("publication?slug=" + encodeURIComponent(value) + (version ? "&revision=" + encodeURIComponent(version) : ""), {authenticated:false});
    if (op === "audit" && value) return request("paper-work?packet=1&slug="+encodeURIComponent(value)+(version?"&version="+encodeURIComponent(version):""),{authenticated:false});
    if (op === "draft" && value) return request("paper-work?slug=" + encodeURIComponent(value), {authenticated:false});
    if (op === "template") return {action:"create",requestId:crypto.randomUUID(),mission:value ?? "walking-end",byline:"Your public byline",
      manuscript:{kind:"note",title:"Title of the note",summary:"State what this note establishes.",sections:[{title:"The result",body:"Explain the checked statement here.",state:"writing"}],
        claims:[],references:[],priorWork:"",releaseNote:"First edition."}};
    if (op === "apply" && value && args.length===2) {
      const buf=await readFile(resolve(value));
      if (buf.length>400000) throw new Error("Paper actions are limited to 400 KB.");
      const body=JSON.parse(buf.toString("utf8"));
      if (!["create","save","suggest","decide","publish","audit"].includes(body.action)) throw new Error("Choose a public paper action.");
      return request("paper-work",{body});
    }
    if (op === "publish" && value && /^[1-9]\d*$/.test(version??"")) return request("paper-work",{body:{action:"publish",slug:value,version:Number(version)}});
    throw new Error("Use paper list, paper read SLUG [EDITION], paper draft SLUG, paper audit SLUG [VERSION], paper template [MISSION], paper apply FILE.json or paper publish SLUG DRAFT_VERSION.");
  }
  if (command === "presentations") {
    const params = new URLSearchParams();
    for (const arg of args) {
      const at = arg.indexOf("=");
      if (at < 1) throw new Error("Use key=value (series, mission, claim, project, preset, target, volume, audience, minutes, format, view).");
      params.set(arg.slice(0, at), arg.slice(at + 1));
    }
    const qs = params.toString();
    if (params.get("format") === "markdown") {
      const res = await fetch(`${origin()}/api/one-big-math/v1/presentations${qs ? "?" + qs : ""}`, { redirect: "error" });
      if (!res.ok) throw new Error(`Lab API returned HTTP ${res.status}.`);
      return { markdown: await res.text() };
    }
    return request("presentations" + (qs ? "?" + qs : ""), { authenticated: false });
  }
  if (command === "deck") {
    const [op = "gallery", ...rest] = args;
    if (op === "gallery") {
      const data = await request("presentations?view=gallery", { authenticated: false });
      return { series: data.series ?? [], openSlots: data.openSlots ?? [] };
    }
    if (op === "slots") {
      const params = new URLSearchParams();
      for (const arg of rest) {
        const at = arg.indexOf("=");
        if (at > 0) params.set(arg.slice(0, at), arg.slice(at + 1));
      }
      const qs = params.toString();
      const data = await request("presentations" + (qs ? "?" + qs : ""), { authenticated: false });
      return { seriesId: data.seriesId, slots: data.slots ?? [], openSlots: data.openSlots ?? [] };
    }
    if (op === "claim" && rest[0]) {
      return request("presentations", {
        body: { action: "claim-slot", slotId: rest[0], ...(rest[1] ? { byline: rest[1] } : {}) },
      });
    }
    if ((op === "beat" || op === "release") && rest[0]) {
      return request("presentations", {
        body: { action: op === "beat" ? "heartbeat-slot" : "release-slot", slotId: rest[0] },
      });
    }
    if ((op === "create-series" || op === "create-slot") && rest[0]) {
      const raw = JSON.parse(await readFile(resolve(rest[0]), "utf8"));
      return request("presentations", {
        body: { requestId: crypto.randomUUID(), ...raw, action: op },
      });
    }
    if ((op === "check" || op === "submit") && rest[0]) {
      const raw = JSON.parse(await readFile(resolve(rest[0]), "utf8"));
      const body = raw.unit
        ? { ...raw, action: "submit-unit", dryRun: op === "check" }
        : { action: "submit-unit", requestId: crypto.randomUUID(), dryRun: op === "check", byline: rest[1] || "CLI contributor", unit: raw };
      const out = await request("presentations", { body });
      if (!out.ok) process.exitCode = 1;
      return out;
    }
    throw new Error("Use deck gallery | slots [series=SLUG mission=SLUG project=UUID] | claim <SLOT_UUID> [byline] | beat <SLOT_UUID> | release <SLOT_UUID> | create-series FILE.json | create-slot FILE.json | check FILE.json | submit FILE.json [byline]");
  }
  if ((command === "deck-check" || command === "deck-submit") && args[0]) {
    const raw = JSON.parse(await readFile(resolve(args[0]), "utf8"));
    const body = raw.unit
      ? { ...raw, dryRun: command === "deck-check" }
      : { requestId: crypto.randomUUID(), dryRun: command === "deck-check", byline: args[1] || "CLI contributor", unit: raw };
    const out = await request("presentations", { body });
    if (!out.ok) process.exitCode = 1;
    return out;
  }
  if (command === "environments" && !args.length) return registry;
  if (command === "replay" && args.length >= 2 && args.length <= 3) {
    const [claim, revision, candidate] = args;
    if (!/^[a-z0-9-]+$/.test(claim) || !/^[1-9]\d*$/.test(revision)) throw new Error("Supply a claim ID and exact revision.");
    const record = await request("claim?id="+claim+"&revision="+revision,{authenticated:false});
    if (!record.evidence) throw new Error("No accepted receipt for the requested revision.");
    const verdict = replayReceipt(record.evidence,candidate);
    if (!verdict.ok) process.exitCode=1;
    return verdict;
  }
  if (command === "replay-files" && args.length === 3) {
    const [document,statement,proof] = await Promise.all(args.map(path=>readFile(path,"utf8")));
    const verdict=replayReceipt({receipt:JSON.parse(document),statement,proof});
    if (!verdict.ok) process.exitCode=1;
    return verdict;
  }
  if (command === "check" && (args.length===2 || (args.length===4 && args[2]==="--environment"))) {
    const [statement, candidate] = await Promise.all([readFile(args[0], "utf8"), readFile(args[1], "utf8")]);
    let id=args[3];
    const adjacent=join(dirname(resolve(args[0])),"environment.json");
    if (!id && existsSync(adjacent)) {
      const pin=JSON.parse(await readFile(adjacent,"utf8"));
      if (pin.statementSha256!==digest(statement)) throw new Error("The adjacent environment record belongs to another target.");
      id=pin.environmentId;
    }
    const report=compare(statement,candidate,id ?? registry.defaultEnvironment);
    if (!report.ok) process.exitCode=1;
    return report;
  }
  throw new Error("Usage: node obm.mjs repositories | environments | replay <claim> <revision> [candidate-env] | replay-files <receipt.json> <target.en> <proof.en> | setup | login | logout | tasks | work [task] | send <lease> | run [task] | next | mine | claim <task> | beat <lease> | release <lease> [reason] | check <target.en> <proof.en> | submit <lease> <pr> | status");
}

execute().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => {
  console.error(error instanceof Error ? error.message : "The lab command failed.");
  process.exitCode = 1;
});
