const assert = require('node:assert');
const net = require('node:net');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { ImapFlow } = require('imapflow');
const { ImapService, extractCode, isFromBambu, normalizeAppPassword } = require('../dist/imap/imap.service');

/** Just enough of an IMAP server to exercise the real client library. */
class FakeImapServer {
  messages = [];
  nextUid = 1;
  sockets = new Set();
  bodyFetches = [];

  constructor() {
    this.server = net.createServer((socket) => this.serve(socket));
  }

  listen() {
    return new Promise((resolve) => this.server.listen(0, '127.0.0.1', () => resolve(this.server.address().port)));
  }

  add(subject, body, { from = 'noreply', date = new Date(), notify = true } = {}) {
    const uid = this.nextUid++;
    this.messages.push({ uid, subject, body, from, date });
    if (notify) this.notify(`* ${this.messages.length} EXISTS`);
    return uid;
  }

  removeFirst() {
    this.messages.shift();
    this.notify('* 1 EXPUNGE');
  }

  notify(line) {
    for (const socket of this.sockets) if (socket.idleTag) socket.write(`${line}\r\n`);
  }

  dropConnections() {
    for (const socket of this.sockets) socket.destroy();
  }

  close() {
    this.dropConnections();
    this.server.close();
  }

  serve(socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('* OK [CAPABILITY IMAP4rev1 IDLE] ready\r\n');
    let buffer = '';
    socket.on('data', (data) => {
      buffer += data;
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        this.handle(socket, buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
      }
    });
  }

  handle(socket, line) {
    if (line === 'DONE') {
      socket.write(`${socket.idleTag} OK done\r\n`);
      socket.idleTag = undefined;
      return;
    }

    const [tag, command, ...rest] = line.split(' ');
    const ok = (lines = []) => socket.write([...lines, `${tag} OK done`, ''].join('\r\n'));

    switch (command.toUpperCase()) {
      case 'CAPABILITY':
        return ok(['* CAPABILITY IMAP4rev1 IDLE']);
      case 'LIST':
      case 'LSUB':
        return ok([`* ${command} () "/" INBOX`]);
      case 'SELECT':
      case 'EXAMINE':
        return ok([
          '* FLAGS ()',
          `* ${this.messages.length} EXISTS`,
          '* OK [UIDVALIDITY 1] ok',
          `* OK [UIDNEXT ${this.nextUid}] ok`,
        ]);
      case 'IDLE':
        socket.idleTag = tag;
        return socket.write('+ idling\r\n');
      case 'UID':
        return ok(this.fetch(rest));
      default:
        return ok();
    }
  }

  fetch([, range, ...items]) {
    const [first, last] = range.split(':');
    const newest = this.messages.at(-1)?.uid;
    return this.messages.flatMap((m, index) => {
      const wanted = last === '*' ? m.uid >= Number(first) || m.uid === newest : m.uid === Number(first);
      if (!wanted) return [];
      if (items.join(' ').includes('BODY')) {
        this.bodyFetches.push(m.uid);
        const source = `Subject: ${m.subject}\r\nContent-Type: text/plain\r\n\r\n${m.body}\r\n`;
        return [`* ${index + 1} FETCH (UID ${m.uid} BODY[] {${source.length}}\r\n${source})`];
      }
      const date = formatInternalDate(m.date);
      const address = `((NIL NIL "${m.from}" "example.com"))`;
      return [
        `* ${index + 1} FETCH (UID ${m.uid} INTERNALDATE "${date}" ENVELOPE (NIL "${m.subject}" ${address} NIL NIL NIL NIL NIL NIL NIL))`,
      ];
    });
  }
}

function formatInternalDate(date) {
  const [, day, month, year, time] = date.toUTCString().match(/, (\d+) (\w+) (\d+) ([\d:]+)/);
  return `${day}-${month}-${year} ${time} +0000`;
}

async function start(t) {
  const server = new FakeImapServer();
  const port = await server.listen();
  const codes = [];

  class TestService extends ImapService {
    createClient() {
      return new ImapFlow({
        host: '127.0.0.1',
        port,
        secure: false,
        doSTARTTLS: false,
        auth: { user: 'u', pass: 'p' },
        logger: false,
        disableAutoIdle: true,
      });
    }
  }

  const service = new TestService({ setOtp: (code) => codes.push(code) });
  t.after(async () => {
    await service.onModuleDestroy();
    server.close();
  });

  return { server, service, codes };
}

async function until(check, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) assert.fail('timed out waiting');
    await delay(20);
  }
}

const idling = (server) => [...server.sockets].some((socket) => socket.idleTag);

test('reads new Bambu codes, ignores old mail, and never opens other mail', async (t) => {
  const { server, service, codes } = await start(t);
  server.add('Bambu Lab code', 'old 111111');
  service.onModuleInit();
  await until(() => idling(server));

  const other = server.add('Your bank', 'code 999999');
  const bambu = server.add('Bambu Lab code', 'Your code is 222222.');
  await until(() => codes.length === 1);

  assert.deepEqual(codes, ['222222']);
  assert.deepEqual(server.bodyFetches, [bambu]);
  assert.ok(!server.bodyFetches.includes(other));
});

test('still sees the next email after one is deleted', async (t) => {
  const { server, service, codes } = await start(t);
  server.add('hello', 'x');
  server.add('hello', 'x');
  service.onModuleInit();
  await until(() => idling(server));

  server.removeFirst();
  server.add('Bambu Lab code', '333333');
  await until(() => codes.length === 1);
  assert.deepEqual(codes, ['333333']);
});

test('picks up mail that arrived while disconnected', async (t) => {
  const { server, service, codes } = await start(t);
  service.onModuleInit();
  await until(() => idling(server));

  server.dropConnections();
  server.add('Bambu Lab code', '444444', { notify: false });
  await until(() => codes.length === 1, 9000);
  assert.deepEqual(codes, ['444444']);
});

test('recognises senders, codes and app passwords', () => {
  assert.equal(isFromBambu('Your code', 'Bambu Lab noreply@example.com'), true);
  assert.equal(isFromBambu('Your bank', 'bank@example.com'), false);
  assert.equal(extractCode('Your code is 123456.'), '123456');
  assert.equal(extractCode('Order 12345678'), undefined);
  assert.equal(normalizeAppPassword('abcd efgh ijkl mnop'), 'abcdefghijklmnop');
  assert.equal(normalizeAppPassword('my real pass'), 'my real pass');
});
