const path = require("path");
const { loadDotEnvFile, loadConfig } = require("./config");
const { createApp } = require("./app");

const repoRoot = path.resolve(__dirname, "..");
loadDotEnvFile(path.join(repoRoot, ".env"));

const config = loadConfig(process.env, { repoRoot });
const server = createApp({ config });

server.listen(config.port, "127.0.0.1", () => {
  console.log(
    `OpenLib Node.js 22 server listening on http://127.0.0.1:${config.port} (authBackend=${config.authBackend})`
  );
});
