#!/usr/bin/env node
// One-time Google OAuth helper: opens the consent page, then saves GOOGLE_REFRESH_TOKEN into dashboard/.dev.vars.
// Add http://127.0.0.1:8976/callback as an authorised redirect URI on your OAuth client first.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const VARS = fileURLToPath(new URL('../dashboard/.dev.vars', import.meta.url));
const PORT = 8976;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks'
].join(' ');

function readVars() {
  let text = '';
  try { text = readFileSync(VARS, 'utf8'); } catch { /* created on save */ }
  const vars = {};
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return { text, vars };
}

function saveToken(text, token) {
  const line = `GOOGLE_REFRESH_TOKEN=${token}`;
  const next = /^GOOGLE_REFRESH_TOKEN=.*$/m.test(text)
    ? text.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m, line)
    : text.replace(/\n?$/, '\n') + line + '\n';
  writeFileSync(VARS, next, { mode: 0o600 });
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  execFile(cmd, args, () => {});
}

const { text, vars } = readVars();
if (!vars.GOOGLE_CLIENT_ID || !vars.GOOGLE_CLIENT_SECRET) {
  console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in dashboard/.dev.vars first.');
  process.exit(1);
}

const state = randomBytes(16).toString('hex');
const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: vars.GOOGLE_CLIENT_ID,
  redirect_uri: REDIRECT,
  response_type: 'code',
  scope: SCOPES,
  access_type: 'offline',
  prompt: 'consent',
  state
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url, REDIRECT);
  if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }
  const finish = (code, message, exit) => {
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
    console.log(message);
    server.close();
    process.exitCode = exit;
  };
  if (url.searchParams.get('state') !== state) return finish(400, 'State mismatch. Run the script again.', 1);
  const code = url.searchParams.get('code');
  if (!code) return finish(400, `Google returned an error: ${url.searchParams.get('error') || 'no code'}`, 1);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: vars.GOOGLE_CLIENT_ID,
      client_secret: vars.GOOGLE_CLIENT_SECRET,
      redirect_uri: REDIRECT,
      grant_type: 'authorization_code'
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.refresh_token) {
    return finish(500, `Token exchange failed: ${body.error || response.status}. ${body.error_description || ''}`, 1);
  }
  saveToken(text, body.refresh_token);
  finish(200, 'Saved GOOGLE_REFRESH_TOKEN to dashboard/.dev.vars. You can close this tab. If the Worker is deployed, also run: npx wrangler secret put GOOGLE_REFRESH_TOKEN', 0);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Opening Google consent. If nothing opens, visit:\n' + authUrl + '\n');
  openBrowser(authUrl);
});
