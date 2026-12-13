import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

const directory = new URL("../evidence/decisions/", import.meta.url);
const files = (await readdir(directory)).filter(name => name.endsWith(".json")).sort();
if (!files.length) throw new Error("No decision evidence found");

for (const name of files) {
  const bytes = await readFile(new URL(name, directory));
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (name !== hash + ".json") throw new Error(`Evidence hash mismatch for ${name}`);
  JSON.parse(bytes.toString("utf8"));
  console.log("OK", hash);
}
console.log(`Verified ${files.length} local files against their SHA-256 filenames.`);
