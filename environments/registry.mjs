import data from "./registry.json" with { type: "json" };

export const registry = data;
// Older public manifests and receipts used this exact package pair implicitly.
// Its meaning stays fixed when the default for newly authored work moves.
export const originalPackageEnvironment = "env-c8e1b1154b6fbdc67de1ddf458d80e3aa507f59f568798dc419713a0607965ca";
export const originalCliEnvironment = "env-a71e424c21666fb32e038582027027f0660b621507e6b940ec0b6abe0f9564a9";

export function findEnvironment(id) {
  return registry.environments.find(environment => environment.id === id);
}

export function requireEnvironment(id, purpose = "replay") {
  const environment = findEnvironment(id);
  if (!environment) throw new Error("This Endash environment is not registered.");
  if (environment.status === "quarantined") throw new Error("This environment is quarantined. See its published incident record.");
  if (purpose === "submission" && (environment.status !== "active" || environment.lock.kind !== "npm"))
    throw new Error("This environment is closed to new submissions.");
  return environment;
}

// Only an independent historical comparison can follow this explicit pin.
// Submission, lease and credit checks always use the assigned environment.
export function comparisonEnvironment(original) {
  if (original.status !== "quarantined" || !original.recheckEnvironment)
    return requireEnvironment(original.id);
  const next = requireEnvironment(original.recheckEnvironment);
  if (next.lock.kind !== "npm" || next.lock.policy !== original.lock.policy)
    throw new Error("No compatible independent checker is registered.");
  return next;
}

export function matchesVerifier(environment, verifier, policy) {
  const { lock, id } = environment;
  return verifier.name === "Endash" && lock.policy === policy && lock.kernel.version === verifier.version &&
    lock.kernel.node === verifier.executable.sha256 && lock.stdlib.sha256 === verifier.library.sha256 &&
    (!verifier.environmentId || id === verifier.environmentId) &&
    (!verifier.libraryVersion || lock.stdlib.version === verifier.libraryVersion);
}

export function receiptEnvironment(verifier, policy) {
  const choices = verifier.environmentId ? [verifier.environmentId] : [originalPackageEnvironment, originalCliEnvironment];
  for (const id of choices) {
    const environment = findEnvironment(id);
    if (environment && matchesVerifier(environment,verifier,policy)) return environment;
  }
  throw new Error("The browser checker and library differ from the ones pinned in this receipt.");
}

export function objectName(hash, extension) {
  if (!/^[a-f0-9]{64}$/.test(hash) || !["mjs","cjs","json","tgz","cjs.gz","json.gz"].includes(extension)) throw new Error("Invalid archive object.");
  return "objects/" + hash + "." + extension;
}
