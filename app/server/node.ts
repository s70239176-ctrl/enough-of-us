/** Adapts a web-standard handler (Request in, Response out) to Node's http signature. */
import type { IncomingMessage, ServerResponse } from 'node:http';

const HARD_BODY_LIMIT = 64 * 1024;

export function toNodeHandler(handle: (request: Request) => Promise<Response>) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > HARD_BODY_LIMIT) {
        res.writeHead(413, { connection: 'close' }).end();
        return;
      }
      chunks.push(chunk);
    }
    const method = req.method ?? 'GET';
    const hasBody = method !== 'GET' && method !== 'HEAD' && size > 0;
    const response = await handle(
      new Request(new URL(req.url ?? '/', 'http://relayer.invalid'), {
        method,
        ...(hasBody ? { body: Buffer.concat(chunks).toString('utf8') } : {}),
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  };
}
