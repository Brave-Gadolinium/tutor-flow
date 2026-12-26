const baseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:3001";
const paths = ["/healthz", "/api/v1/meta"];
if (process.env.REQUIRE_DB === "1") paths.push("/readyz");

for (const path of paths) {
  const response = await fetch(`${baseUrl}${path}`);
  const body = await response.text();
  if (!response.ok) throw new Error(`${path} returned ${response.status}: ${body}`);
  console.log(`${path}: ${response.status}`);
}
