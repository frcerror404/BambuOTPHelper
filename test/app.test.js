const assert = require('node:assert');
const { once } = require('node:events');
const test = require('node:test');
const WebSocket = require('ws');

process.env.UI_PASSWORD = 'correct horse';
process.env.AUTH_SECRET = 'x'.repeat(32);
delete process.env.OTP_MQTT_URL;

const { NestFactory } = require('@nestjs/core');
const { sign } = require('jsonwebtoken');
const { OtpModule } = require('../dist/otp/otp.module');
const { OtpService } = require('../dist/otp/otp.service');
const { findConfigProblems } = require('../dist/config');

const GOOD = {
  GMAIL_USER: 'a@example.com',
  GMAIL_APP_PASSWORD: 'x',
  UI_PASSWORD: 'correct horse',
  AUTH_SECRET: 'x'.repeat(32),
};

test('refuses missing or well-known secrets', () => {
  assert.deepEqual(findConfigProblems(GOOD), []);
  assert.equal(findConfigProblems({}).length, 4);
  assert.equal(findConfigProblems({ ...GOOD, UI_PASSWORD: 'password' }).length, 1);
  assert.equal(findConfigProblems({ ...GOOD, AUTH_SECRET: 'supersecretkey' }).length, 1);
});

test('web access', async (t) => {
  const app = await NestFactory.create(OtpModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const base = await app.getUrl();
  const otp = app.get(OtpService);

  const login = (password) =>
    fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password }),
    });
  const getOtp = (token) => fetch(`${base}/otp`, { headers: { Authorization: `Bearer ${token}` } });

  const { token } = await (await login('correct horse')).json();

  await t.test('rejects missing and forged tokens', async () => {
    assert.equal((await fetch(`${base}/otp`)).status, 401);
    assert.equal((await getOtp(sign({ sub: 'admin' }, process.env.AUTH_SECRET))).status, 401);
  });

  await t.test('delivers codes over /ws and /otp', async () => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${token}`);
    await once(socket, 'open');
    const message = once(socket, 'message');
    otp.setOtp('123456', new Date());
    assert.equal(JSON.parse((await message)[0]).code, '123456');
    assert.equal((await (await getOtp(token)).json()).code, '123456');
    socket.close();
  });

  await t.test('closes /ws without a valid token', async () => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/ws?token=nope`);
    const [code] = await once(socket, 'close');
    assert.equal(code, 1008);
  });

  await t.test('leaves Socket.IO upgrades alone', async () => {
    const socket = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
    await once(socket, 'open');
    socket.close();
  });

  await t.test('ignores expired codes', async () => {
    otp.setOtp('654321', new Date(Date.now() - 60 * 60_000));
    assert.equal((await (await getOtp(token)).json()).code, '123456');
  });

  await t.test('blocks repeated bad logins', async () => {
    for (let i = 0; i < 10; i += 1) assert.equal((await login('wrong')).status, 401);
    assert.equal((await login('wrong')).status, 429);
  });
});
