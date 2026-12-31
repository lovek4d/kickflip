// [The board's answers go in brotli](../docs/adr/2026-12-31-1645-the-boards-answers-go-in-brotli.md)
// How the board server's text goes over the wire: brotli to a browser that takes it, else gzip, else as it is.
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
// Smaller than gzip on every answer and quicker on the large ones; past it the time climbs steeply.
const LEVEL = 5;
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg\+xml)/;
// Below this the headers outweigh what compressing saves.
const LEAST = 1024;

// body, of the content type, for a request whose accept-encoding is accept. → {body, headers}
/** @param {Buffer} body @param {string} [type] @param {string} [accept] */
export async function compressed(body, type = '', accept = '') {
  if (!COMPRESSIBLE.test(type)) return { body, headers: {} };
  const headers = { vary: 'accept-encoding' };
  if (body.length < LEAST) return { body, headers };
  if (/\bbr\b/.test(accept)) {
    const params = { [zlib.constants.BROTLI_PARAM_QUALITY]: LEVEL, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length };
    return { body: await brotli(body, { params }), headers: { ...headers, 'content-encoding': 'br' } };
  }
  if (/\bgzip\b/.test(accept)) return { body: await gzip(body), headers: { ...headers, 'content-encoding': 'gzip' } };
  return { body, headers };
}
