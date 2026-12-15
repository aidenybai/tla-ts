import { createServer } from 'node:net';
import Client from './lib/client.js';
import {
  CIPHER_INFO,
  MAC_INFO,
  NullDecipher,
  createCipher,
  createDecipher,
  init,
} from './lib/protocol/crypto.js';

await init;

const hostilePacket = () => {
  const packet = Buffer.alloc(16, 0);
  packet.writeUInt32BE(12, 0);
  packet[4] = 200;
  return packet;
};

const askClient = () =>
  new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const server = createServer((socket) => {
      socket.on('error', () => {});
      socket.write('SSH-2.0-Fake\r\n');
      let isSent = false;
      socket.on('data', () => {
        if (isSent) return;
        isSent = true;
        socket.write(hostilePacket());
      });
    });
    server.on('error', () => done({ name: 'server error', message: '' }));
    server.listen(0, '127.0.0.1', () => {
      const client = new Client();
      const finish = (value) => {
        done(value);
        client.end();
        server.close();
      };
      client.on('error', (err) => finish({ name: err.constructor.name, message: err.message }));
      client.on('ready', () => finish({ name: 'ready', message: '' }));
      client.connect({
        host: '127.0.0.1',
        port: server.address().port,
        username: 'user',
        password: 'pass',
      });
    });
    setTimeout(() => done({ name: 'timeout', message: '' }), 500);
  });

const plainDecipher = (paddingLength) => {
  const received = [];
  const decipher = new NullDecipher(0, (payload) => {
    received.push(Buffer.from(payload).toString('latin1'));
  });
  const packet = Buffer.alloc(16, 0);
  packet.writeUInt32BE(12, 0);
  packet[4] = paddingLength;
  packet.set(Buffer.from('abc'), 5);
  try {
    decipher.decrypt(packet, 0, packet.length);
  } catch (err) {
    return { received, error: err.message };
  }
  return { received, error: '' };
};

const encryptedDecipher = (cipherName, paddingLength) => {
  const cipherInfo = CIPHER_INFO[cipherName];
  const macInfo = MAC_INFO['hmac-sha2-256'];
  const written = [];
  const received = [];
  const cipher = createCipher({
    outbound: {
      cipherInfo,
      cipherKey: Buffer.alloc(cipherInfo.keyLen, 1),
      cipherIV: Buffer.alloc(cipherInfo.ivLen, 2),
      macInfo,
      macKey: Buffer.alloc(macInfo.len, 3),
      seqno: 0,
      onWrite: (chunk) => written.push(Buffer.from(chunk)),
    },
  });
  const decipher = createDecipher({
    inbound: {
      decipherInfo: cipherInfo,
      decipherKey: Buffer.alloc(cipherInfo.keyLen, 1),
      decipherIV: Buffer.alloc(cipherInfo.ivLen, 2),
      macInfo,
      macKey: Buffer.alloc(macInfo.len, 3),
      seqno: 0,
      onPayload: (payload) => received.push(Buffer.from(payload).toString('latin1')),
    },
  });
  const packet = cipher.allocPacket(1);
  if (paddingLength !== undefined) packet[4] = paddingLength;
  packet[5] = 0x41;
  cipher.encrypt(packet);
  const wire = Buffer.concat(written);
  try {
    decipher.decrypt(wire, 0, wire.length);
  } catch (err) {
    return { received, error: err.message };
  }
  return { received, error: '' };
};

const client = await askClient();
const hostilePlain = plainDecipher(200);
const validPlain = plainDecipher(8);
const hostileCtr = encryptedDecipher('aes128-ctr', 200);
const validCtr = encryptedDecipher('aes128-ctr', undefined);
const hostileGcm = encryptedDecipher('aes256-gcm', 200);
const validGcm = encryptedDecipher('aes256-gcm', undefined);
const hostileChaCha = encryptedDecipher('chacha20-poly1305@openssh.com', 200);
const validChaCha = encryptedDecipher('chacha20-poly1305@openssh.com', undefined);

const isProtocolError = (message, name) => name === 'Error' && message === 'Bad packet length';

const fixed =
  isProtocolError(client.message, client.name) &&
  isProtocolError(hostilePlain.error, 'Error') &&
  isProtocolError(hostileCtr.error, 'Error') &&
  isProtocolError(hostileGcm.error, 'Error') &&
  isProtocolError(hostileChaCha.error, 'Error');

export const outputs = {
  leaked: !fixed,
  fixed,
  controls:
    client.name !== 'ready' &&
    client.name !== 'timeout' &&
    hostilePlain.error !== '' &&
    hostileCtr.error !== '' &&
    hostileGcm.error !== '' &&
    hostileChaCha.error !== '' &&
    validPlain.received.join(',') === 'abc' &&
    validPlain.error === '' &&
    validCtr.received.join(',') === 'A' &&
    validCtr.error === '' &&
    validGcm.received.join(',') === 'A' &&
    validGcm.error === '' &&
    validChaCha.received.join(',') === 'A' &&
    validChaCha.error === '',
};
