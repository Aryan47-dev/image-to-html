export function logGeneration(metrics, scope = "generate") {
  console.log(JSON.stringify({ ts: new Date().toISOString(), scope, ...metrics }));
}
