import fs from "node:fs";

// Single source of truth: the version lives in package.json only.
export const VERSION = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
