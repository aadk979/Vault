/**
 * Malware scanning.
 *
 * Primary engine: ClamAV daemon (clamd) over TCP using the INSTREAM protocol,
 * which lets us stream object bytes straight from S3 to the scanner without
 * buffering the whole file in memory. Configure with CLAMAV_HOST / CLAMAV_PORT.
 *
 * Fallback (when CLAMAV_HOST is unset): an EICAR-only pattern match so local
 * development and CI need no daemon. The fallback is NOT a real scanner — it
 * only recognises the standard EICAR test file.
 */
import net from 'node:net';
import type { Readable } from 'node:stream';
import { config } from '../config.js';

export interface ScanResult {
  verdict: 'clean' | 'infected' | 'error';
  threat: string | null;
  engine: string;
  raw?: string;
}

// The EICAR test string, assembled at runtime so this source file does not
// itself trip antivirus / repo scanners.
const EICAR =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}' + '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** Scan a readable stream of file bytes and return a verdict. */
export async function scanStream(stream: Readable): Promise<ScanResult> {
  if (config.clamav.host) return clamdInstream(stream);
  // Dev fallback: buffer and pattern-match EICAR only.
  const buf = await readAll(stream);
  if (buf.toString('latin1').includes(EICAR)) {
    return { verdict: 'infected', threat: 'EICAR-Test-File', engine: 'eicar-fallback' };
  }
  return { verdict: 'clean', threat: null, engine: 'eicar-fallback' };
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

/**
 * clamd INSTREAM: send `zINSTREAM\0`, then a sequence of <4-byte BE length><chunk>
 * frames, terminated by a zero-length frame. clamd replies with one line:
 *   "stream: OK"                         -> clean
 *   "stream: <Threat-Name> FOUND"        -> infected
 *   "... ERROR" / anything else          -> engine error
 */
function clamdInstream(stream: Readable): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: config.clamav.host, port: config.clamav.port });
    sock.setTimeout(config.clamav.timeoutMs);

    let reply = '';
    let settled = false;
    const finish = (r: ScanResult) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(r);
    };
    const fail = (e: Error) => {
      if (settled) return;
      settled = true;
      stream.destroy();
      sock.destroy();
      reject(e);
    };

    sock.on('error', fail);
    sock.on('timeout', () => fail(new Error('clamd connection timed out')));
    sock.on('data', (d) => {
      reply += d.toString('utf8');
    });
    sock.on('close', () => {
      const text = reply.replace(/\0/g, '').trim();
      if (/:\s*OK$/.test(text)) return finish({ verdict: 'clean', threat: null, engine: 'clamav', raw: text });
      const found = text.match(/:\s*(.+)\s+FOUND$/);
      if (found) return finish({ verdict: 'infected', threat: found[1], engine: 'clamav', raw: text });
      return finish({ verdict: 'error', threat: null, engine: 'clamav', raw: text || 'no response' });
    });

    sock.on('connect', () => {
      sock.write('zINSTREAM\0');

      stream.on('data', (chunk: Buffer) => {
        const len = Buffer.allocUnsafe(4);
        len.writeUInt32BE(chunk.length, 0);
        sock.write(len);
        // Apply backpressure: pause the source until the socket drains.
        if (!sock.write(chunk)) {
          stream.pause();
          sock.once('drain', () => stream.resume());
        }
      });
      stream.on('end', () => {
        sock.write(Buffer.from([0, 0, 0, 0])); // zero-length frame = end of stream
      });
      stream.on('error', fail);
    });
  });
}
