export function logGeneration(metrics) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), scope: "generate", ...metrics }));
}
