import { createHmac } from "node:crypto";
if (process.env.GITHUB_REPOSITORY_ID!=="1475425185" || process.env.GITHUB_REF!=="refs/heads/main") throw new Error("Use the trusted main branch.");
const query='query{user(login:"hotdocx"){id sponsorsListing{isPublic activeGoal{kind targetValue percentComplete title} tiers(first:100){nodes{id name monthlyPriceInCents isOneTime isCustomAmount}}}}}';
// Repository installation tokens cannot read every personal Sponsors field. The lab has its own
// account-authorized reader, so a restricted public query must still trigger the private reconciliation.
let listing;
try {
  const result=await fetch("https://api.github.com/graphql",{method:"POST",headers:{authorization:"Bearer "+process.env.GITHUB_TOKEN,"content-type":"application/json"},body:JSON.stringify({query}),redirect:"error",signal:AbortSignal.timeout(25000)});
  const document=await result.json();
  if(result.ok && !document.errors?.length && document.data?.user?.id==="U_kgDODL2eHw")listing=document.data.user.sponsorsListing;
} catch { /* The server-side reader can supply the listing. */ }
const body=JSON.stringify(listing?{listing}:{}),stamp=String(Date.now());
if (!/^[0-9a-f]{64}$/.test(process.env.OBM_MAINTENANCE_KEY??""))throw new Error("The maintenance callback is not configured.");
const mac=createHmac("sha256",Buffer.from(process.env.OBM_MAINTENANCE_KEY,"hex")).update("one-big-math/maintenance/v1\n"+stamp+"\n"+body).digest("hex");
const res=await fetch("https://lastrevision-app.happywater-1696ca45.eastus2.azurecontainerapps.io/api/one-big-math/v1/maintenance",{
  method:"POST",headers:{"content-type":"application/json","x-obm-timestamp":stamp,"x-obm-signature":mac},body,redirect:"error",signal:AbortSignal.timeout(100000)});
if(!res.ok)throw new Error("The lab reconciliation returned HTTP "+res.status);
const status=await res.json();console.log("Public listing refreshed:",Boolean(listing||status.privateReconciled), "Account reconciliation:",status.privateReconciled?"complete":status.reader);
