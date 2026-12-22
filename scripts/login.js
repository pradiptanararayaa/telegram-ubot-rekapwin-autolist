'use strict';

const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const fs = require('node:fs');
const path = require('node:path');
const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { loadConfig } = require('../src/config');

async function main() {
  const config = loadConfig();
  if (!config.telegram.apiId || !config.telegram.apiHash) {
    throw new Error('Set TG_API_ID and TG_API_HASH in .env before running login.');
  }
  const client = new TelegramClient(
    new StringSession(config.telegram.session || ''),
    Number(config.telegram.apiId),
    config.telegram.apiHash,
    { connectionRetries: 5 }
  );
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    await client.start({
      phoneNumber: () => rl.question('Phone number (international format): '),
      phoneCode: () => rl.question('Login code: '),
      password: () => rl.question('2FA password (press Enter if none): '),
      onError: (error) => console.error(`Login error: ${error.message}`)
    });
    const session = client.session.save();
    const target = path.join(config.root, 'data', 'session.txt');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, session, { mode: 0o600 });
    console.log(`Session saved to ${target}`);
    console.log('Copy that value into TG_SESSION in .env. Do not commit it.');
  } finally {
    rl.close();
    await client.disconnect();
  }
}

main().catch((error) => {
  console.error(`Fatal: ${error.message}`);
  process.exitCode = 1;
});
