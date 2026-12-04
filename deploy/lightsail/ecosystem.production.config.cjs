module.exports = {
  apps: [{
    name: "openlib-production",
    script: "/var/www/openlib-production/server/index.js",
    cwd: "/var/www/openlib-production",
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    max_memory_restart: "350M",
    min_uptime: "5s",
    max_restarts: 10,
    time: true
  }]
};
