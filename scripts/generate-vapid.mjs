// Generates VAPID keys for Web Push and appends them to .env (and .env.example).
// Run once with: npm run vapid:generate
import webpush from 'web-push';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
const examplePath = path.resolve(__dirname, '../.env.example');

const keys = webpush.generateVAPIDKeys();

function upsertEnv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter((l) => l.trim() !== '');
  const setKey = (key, value) => {
    const i = lines.findIndex((l) => l.startsWith(`${key}=`));
    const line = `${key}=${value}`;
    if (i === -1) lines.push(line);
    else lines[i] = line;
  };
  setKey('VAPID_PUBLIC_KEY', keys.publicKey);
  setKey('VAPID_PRIVATE_KEY', keys.privateKey);
  setKey('VAPID_SUBJECT', 'mailto:admin@tidyitup.app');
  fs.writeFileSync(filePath, lines.join('\n') + '\n');
}

upsertEnv(envPath);
upsertEnv(examplePath);

console.log('VAPID keys generated and saved to .env and .env.example');
console.log('Public key (used by the frontend):');
console.log(keys.publicKey);
