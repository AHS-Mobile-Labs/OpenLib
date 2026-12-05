const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const directories = ["server", "public/js", "scripts", "migration", "tests"];
const files = [
  "public/script.js",
  "public/supabase-client.js",
  "public/firebase-db.js",
  "public/version-check.js"
];

function collect(directory) {
  for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const relative = path.join(directory, entry.name);
    if (entry.isDirectory()) collect(relative);
    else if (/\.(?:cjs|mjs|js)$/.test(entry.name)) files.push(relative);
  }
}

for (const directory of directories) collect(directory);
let failed = 0;
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ["--check", path.join(root, file)], { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`Syntax check failed: ${file}`);
    failed += 1;
  }
}
console.log(`Checked ${files.length} JavaScript files; failures: ${failed}`);
process.exitCode = failed ? 1 : 0;
