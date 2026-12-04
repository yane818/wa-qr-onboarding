// Regenerate docker-compose.yml with N WAHA Core containers:  node gen-compose.js 8
const fs = require('fs');
const n = Number(process.argv[2] || 8);
let y = `# Généré par: node gen-compose.js ${n}
# 1 conteneur WAHA Core = 1 numéro WhatsApp. Pour changer le nombre de places: node gen-compose.js <N>
services:
  app:
    build: .
    restart: unless-stopped
    environment:
      - SERVICE_FQDN_APP_3000
      - PUBLIC_URL=\${PUBLIC_URL}
      - WAHA_API_KEY=\${WAHA_API_KEY}
      - N8N_WEBHOOK_URL=\${N8N_WEBHOOK_URL}
      - WAHA_POOL_SIZE=${n}
      - WAHA_POOL_TEMPLATE=http://waha-{i}:3000
      - APP_INTERNAL_URL=http://app:3000
    volumes:
      - app-data:/app/data
    depends_on:
${Array.from({ length: n }, (_, k) => `      - waha-${k + 1}`).join('\n')}
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/health"]
      interval: 30s
      timeout: 5s
      retries: 3
`;
for (let i = 1; i <= n; i++) {
  y += `
  waha-${i}:
    image: devlikeapro/waha:latest
    restart: unless-stopped
    mem_limit: 400m
    environment:
      - WAHA_API_KEY=\${WAHA_API_KEY}
      - WHATSAPP_DEFAULT_ENGINE=NOWEB
      - WHATSAPP_RESTART_ALL_SESSIONS=True
      - WAHA_PRINT_QR=False
      - WAHA_LOG_LEVEL=warn
      - WAHA_DASHBOARD_ENABLED=False
      - WHATSAPP_SWAGGER_ENABLED=False
    volumes:
      - waha-${i}-sessions:/app/.sessions
      - waha-${i}-media:/app/.media
`;
}
y += `
volumes:
  app-data:
${Array.from({ length: n }, (_, k) => `  waha-${k + 1}-sessions:\n  waha-${k + 1}-media:`).join('\n')}
`;
fs.writeFileSync(__dirname + '/docker-compose.yml', y);
console.log('docker-compose.yml written with', n, 'WAHA containers');
