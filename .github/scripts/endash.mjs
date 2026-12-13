import { createHash, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const upstream=JSON.parse(await readFile(new URL("../../lab-repository.json",import.meta.url),"utf8"));
const repository=upstream.name,repositoryId=upstream.id,branchName=upstream.branch;
if(!/^[a-z0-9-]+\/[a-z0-9_.-]+$/.test(repository) || !Number.isSafeInteger(repositoryId) || !branchName)throw new Error("Invalid reviewed repository identity.");
const lab = "https://lastrevision-app.happywater-1696ca45.eastus2.azurecontainerapps.io/api/one-big-math/v1/github";
const site = "https://hotdocx.github.io/lab";
const context = "One Big Math / Endash";
const sha = /^[a-f0-9]{40}$/;
const filePath = /^proofs\/[a-z0-9-]+\/[a-z0-9-]+\.en$/;

class ResponseError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function json(url, init = {}, withHeaders = false) {
  const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ResponseError(response.status, `${response.status} from ${new URL(url).host}`);
  return withHeaders ? { data, headers: response.headers } : data;
}

function github(path, method = "GET", body, withHeaders = false) {
  return json(`https://api.github.com/repos/${repository}/${path}`, {
    method, headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json",
      "content-type": "application/json", "x-github-api-version": "2022-11-28" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, withHeaders);
}

function deliver(payload) {
  const content = JSON.stringify(payload);
  const stamp = String(Date.now());
  const signature = createHmac("sha256", Buffer.from(process.env.OBM_GITHUB_WEBHOOK_SECRET, "hex"))
    .update(`one-big-math/github/v1\n${stamp}\n${content}`).digest("hex");
  return json(lab, { method: "POST", headers: { "content-type": "application/json", "x-obm-timestamp": stamp, "x-obm-signature": signature, "x-obm-repository-id": String(repositoryId) }, body: content });
}

async function verdict(number, head) {
  try { return await json(`${lab}?repositoryId=${repositoryId}&pull=${number}&head=${head}`); }
  catch (error) { if (error.status === 404) return null; throw error; }
}

async function regularBlob(commit, path) {
  if (!sha.test(commit) || !filePath.test(path)) throw new Error("Unsupported proof coordinates");
  let tree = (await github(`git/commits/${commit}`)).tree.sha;
  const segments = path.split("/");
  for (const [index, name] of segments.entries()) {
    if (!sha.test(tree)) throw new Error("Invalid Git tree");
    const directory = await github(`git/trees/${tree}`);
    const entry = directory.tree.find((item) => item.path === name);
    if (index === segments.length - 1) {
      if (entry?.type !== "blob" || entry.mode !== "100644" || !sha.test(entry.sha) || entry.size < 1 || entry.size > 65_536) return null;
      return entry.sha;
    }
    if (entry?.type !== "tree" || entry.mode !== "040000") return null;
    tree = entry.sha;
  }
}

async function changedProof(pr, base = pr.base.sha) {
  if (pr.changed_files !== 1 || !pr.head.repo || !sha.test(base) || !sha.test(pr.head.sha)) return null;
  const comparison = await github(`compare/${base}...${pr.head.sha}?per_page=1`);
  const [change] = comparison.files ?? [];
  if (comparison.files?.length !== 1 || change?.status !== "added" || !filePath.test(change.filename) ||
      !sha.test(change.sha) || await regularBlob(pr.head.sha, change.filename) !== change.sha) return null;
  return { path: change.filename, blobSha: change.sha };
}

async function setStatus(head, state, description, targetUrl) {
  const combined = await github(`commits/${head}/status?per_page=100`);
  const prior = combined.statuses.find((entry) => entry.context === context);
  if (prior?.state === state && prior.description === description && prior.target_url === targetUrl) return;
  await github(`statuses/${head}`, "POST", { state, description, context, target_url: targetUrl });
}

async function publishVerdict(number, result, target) {
  const marker = "<!-- one-big-math:endash-verdict -->";
  const state = result.status === "accepted" ? "ACCEPTED" : result.status === "rejected" ? "REJECTED" : "CHECKER FAULT";
  const detail = result.status === "accepted" ? `Receipt \`${result.receiptId}\`.` : `Checker code \`${result.code ?? "UNAVAILABLE"}\`.`;
  const body = `${marker}\n**Endash ${state}** at \`${result.headSha}\`. ${detail} [Open the lab record](${target}).`;
  const current = await github(`pulls/${number}`);
  if (current.head.sha !== result.headSha) return;
  for (let page = 1; ; page++) {
    const comments = await github(`issues/${number}/comments?per_page=100&page=${page}`);
    const existing = comments.find((c) => c.user.id === 41898282 && c.body.startsWith(marker));
    if (existing) {
      if (existing.body !== body) await github(`issues/comments/${existing.id}`, "PATCH", { body });
      return;
    }
    if (comments.length < 100) break;
  }
  await github(`issues/${number}/comments`, "POST", { body });
}

function coordinates(pr, file) {
  return { repository, repositoryId, pullRequest: pr.number, headSha: pr.head.sha, baseRef: branchName, ...file };
}

async function recordMerge(pr, result) {
  if (!pr.merged || !sha.test(pr.merge_commit_sha) || pr.head.sha !== result.headSha || pr.number !== result.pullRequest ||
      await regularBlob(pr.merge_commit_sha, result.path) !== result.blobSha) throw new Error("Merged Git blob and accepted receipt disagree");
  return deliver({ kind: "landed", ...coordinates(pr, { path: result.path, blobSha: result.blobSha }),
    mergeCommit: pr.merge_commit_sha, mergedAt: pr.merged_at });
}

async function publishSnapshot() {
  if (!upstream.coordinator) return;
  await publishEdition("records", false);
  await publishEdition("records/all", true);
}

async function publishEdition(folder, allRepositories) {
  const response = await fetch(lab.replace(/\/github$/, allRepositories ? "/snapshot?repos=all" : "/snapshot"), { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Snapshot service returned ${response.status}`);
  const raw = await response.text();
  const snapshot = JSON.parse(raw);
  if (snapshot.version !== 1 || !snapshot.catalog?.missions?.length || !Number.isSafeInteger(snapshot.activity?.cursor)) throw new Error("Invalid lab snapshot");
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  const digest = hash(raw);
  const head = { version: 1, generatedAt: snapshot.generatedAt, cursor: snapshot.activity.cursor, sha256: digest,
    contentDigest: hash(JSON.stringify([snapshot.catalog, snapshot.activity])) };
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = (await github("git/ref/heads/"+encodeURIComponent(branchName))).object.sha;
    try {
      const file = await github(`contents/${folder}/head.json?ref=${base}`);
      const previous = JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));
      if (previous.contentDigest === head.contentDigest || previous.cursor > head.cursor || previous.generatedAt > head.generatedAt) return;
    } catch (error) { if (error.status !== 404) throw error; }
    const commit = await github(`git/commits/${base}`);
    const tree = await github("git/trees", "POST", { base_tree: commit.tree.sha, tree: [
      { path: `${folder}/snapshot-${digest}.json`, mode: "100644", type: "blob", content: raw },
      { path: `${folder}/head.json`, mode: "100644", type: "blob", content: JSON.stringify(head) + "\n" },
    ] });
    const next = await github("git/commits", "POST", { message: `Publish lab record at cursor ${head.cursor}`, tree: tree.sha, parents: [base] });
    try { await github("git/refs/heads/"+encodeURIComponent(branchName), "PATCH", { sha: next.sha, force: false }); return; }
    catch (error) { if (![409, 422].includes(error.status) || attempt === 2) throw error; }
  }
}

async function handle(number, event, wait) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Invalid pull request number");
  let pr = await github(`pulls/${number}`);
  if (pr.base.ref !== branchName || pr.base.repo.id !== repositoryId || !sha.test(pr.head.sha)) return;
  if (event && (event.pull_request.head.sha !== pr.head.sha || event.pull_request.id !== pr.id ||
      event.pull_request.user.id !== pr.user.id || event.pull_request.base.repo.id !== repositoryId ||
      event.pull_request.base.ref !== branchName || event.action === "closed" && pr.state !== "closed")) return;
  const head = pr.head.sha;
  let result = await verdict(number, head);
  if (pr.state === "closed") {
    if (pr.merged && result?.status === "accepted" && !result.mergeCommit) await recordMerge(pr, result);
    return;
  }
  const file = await changedProof(pr);
  if (!file) {
    if (result || /^One-Big-Math:/m.test(pr.body ?? "")) {
      await setStatus(head, "failure", "The PR must add one regular proof file for the claimed task.", site + "/desk");
    }
    return;
  }
  if (!result || result.status === "error") {
    const blob = await github(`git/blobs/${file.blobSha}`);
    const bytes = Buffer.from(blob.content ?? "", "base64");
    if (blob.encoding !== "base64" || blob.size !== bytes.length || bytes.length > 65_536 ||
        createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") !== file.blobSha) throw new Error("Git blob integrity check failed");
    // Only the original GitHub event can attest who supplied a first-link marker.
    const body = event?.pull_request ? event.pull_request.body : pr.body;
    const marker = (body ?? "").split(/\r?\n/).find((line) => line.startsWith("One-Big-Math:")) ?? null;
    try {
      result = await deliver({ kind: "candidate", ...coordinates(pr, file), authorId: pr.user.id, authorLogin: pr.user.login,
        headRepository: pr.head.repo.full_name, senderId: event?.sender?.id ?? null, action: event?.action ?? "reconcile",
        marker, content: bytes.toString("base64") });
    } catch (error) {
      if (![403, 404, 409, 422].includes(error.status)) throw error;
      console.warn(`::warning::PR #${number} was not queued (lab HTTP ${error.status}). Check the lease and author-supplied marker.`);
      await setStatus(head, "error", "Claim this task and add the PR marker from the desk.", site + "/desk");
      return;
    }
  }
  function checkResult(record) {
    if (record?.repositoryId !== repositoryId || record.repository !== repository || record.pullRequest !== number ||
        record.headSha !== head || record.blobSha !== file.blobSha || record.path !== file.path) {
      throw new Error("Candidate and lab result disagree");
    }
  }
  checkResult(result);
  const target = `${site}/claims/${encodeURIComponent(result.claimId)}?revision=${result.revision}`;
  if (["pending", "checking"].includes(result.status)) {
    await setStatus(head, "pending", "Queued for the hosted Endash checker.", target);
    // The hosted broker wakes every two minutes. Cover two cycles, including a cold start.
    const polls = Math.max(0, Math.min(20, Number(process.env.OBM_PR_POLL_COUNT ?? 20) || 0));
    for (let attempt = 0; wait && attempt < polls && ["pending", "checking"].includes(result.status); attempt++) {
      await delay(12_000);
      result = await verdict(number, head);
      checkResult(result);
    }
  }
  if (["pending", "checking"].includes(result.status)) return;
  if (result.status !== "accepted") {
    await setStatus(head, result.status === "rejected" ? "failure" : "error", `Endash: ${result.code ?? result.status}`.slice(0, 140), target);
    await publishVerdict(number, result, target);
    return;
  }
  if (!result.receiptId || !result.current) {
    await setStatus(head, "error", "The accepted revision is historical. Review before landing.", target);
    return;
  }
  pr = await github(`pulls/${number}`);
  if (pr.head.sha !== head || pr.base.repo.id !== repositoryId || pr.base.ref !== branchName) return;
  if (pr.draft) {
    await setStatus(head, "success", "Endash accepted this draft. Mark it ready to land the proof.", target);
    await publishVerdict(number, result, target);
    console.log(`PR #${number} is verified and awaits its author's ready-for-review event.`);
    return;
  }
  if (!pr.merged) {
    if (pr.state !== "open") return;
    const currentMain = (await github("git/ref/heads/"+encodeURIComponent(branchName))).object.sha;
    const checked = await changedProof(pr, currentMain);
    if (!checked || checked.path !== result.path || checked.blobSha !== result.blobSha) throw new Error("The current diff no longer matches the receipt");
    try {
      await github(`contents/${result.path}?ref=${currentMain}`);
      throw new Error("A file already occupies the proof path on main");
    } catch (error) { if (error.status !== 404) throw error; }
    await setStatus(head, "success", "Endash accepted the frozen statement. Open the receipt to replay.", target);
    await publishVerdict(number, result, target);
    try {
      await github(`pulls/${number}/merge`, "PUT", { sha: head, merge_method: "squash", commit_title: `Verify ${result.claimId} (#${number})` });
    } catch (error) {
      const current = await github(`pulls/${number}`);
      if (current.head.sha !== head) return;
      if (!current.merged) throw error;
    }
    pr = await github(`pulls/${number}`);
  }
  await recordMerge(pr, result);
  await publishSnapshot();
  console.log(`PR #${number} landed at ${pr.merge_commit_sha} with receipt ${result.receiptId}`);
}

async function main() {
  if (process.env.GITHUB_REF !== "refs/heads/"+branchName || process.env.GITHUB_REPOSITORY?.toLowerCase() !== repository || !process.env.GITHUB_TOKEN ||
      !/^[0-9a-f]{64}$/.test(process.env.OBM_GITHUB_WEBHOOK_SECRET ?? "")) throw new Error("Missing proof repository configuration");
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
  if (process.env.GITHUB_REPOSITORY_ID !== String(repositoryId) || (event.repository && event.repository.id !== repositoryId)) throw new Error("Unexpected repository");
  if (process.env.GITHUB_EVENT_NAME === "pull_request_target") return handle(event.pull_request.number, event, true);
  if (!["workflow_dispatch", "schedule"].includes(process.env.GITHUB_EVENT_NAME)) throw new Error("Unexpected intake event");
  if (process.env.INPUT_PULL) return handle(Number(process.env.INPUT_PULL), null, true);
  const outstanding = await json(lab + "?pendingLandings=1&repositoryId=" + repositoryId);
  const pagePath = `pulls?state=open&base=${encodeURIComponent(branchName)}&sort=created&direction=asc&per_page=20`;
  const first = await github(pagePath, "GET", undefined, true);
  const lastLink = first.headers.get("link")?.match(/<([^>]+)>; rel="last"/)?.[1];
  const last = lastLink ? Number(new URL(lastLink).searchParams.get("page")) : 1;
  if (!Number.isSafeInteger(last) || last < 1) throw new Error("Unexpected GitHub pagination.");
  const page = Math.floor(Date.now() / 300_000) % last + 1;
  const open = page === 1 ? first.data : await github(pagePath + "&page=" + page);
  const numbers = new Set([...outstanding.pulls, ...open].map(row => row.pullRequest ?? row.number));
  let failed = false;
  for (const number of numbers) {
    try { await handle(number, null, false); }
    catch (error) { failed = true; console.error(`PR #${number}: ${error.message}`); }
  }
  await publishSnapshot();
  if (failed) process.exitCode = 1;
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
