import http from 'node:http';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGateway, readGatewayKeys } from './gateway/gateway.mjs';

const assets = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/index.html', ['index.html', 'text/html; charset=utf-8']],
    ['/css/custom.css', ['css/custom.css', 'text/css; charset=utf-8']],
    ['/css/tailwind.min.css', ['css/tailwind.min.css', 'text/css; charset=utf-8']],
    ['/js/app.js', ['js/app.js', 'text/javascript; charset=utf-8']]
]);

export function createPixabayServer(options = {}) {
    const gateway = createGateway('pixabay', { ...options, keys: {
        PIXABAY_API_KEY: (options.keys || readGatewayKeys()).PIXABAY_API_KEY || ''
    } });
    const files = new Map([...assets].map(([route, [file, type]]) => {
        const name = fileURLToPath(new URL(file, import.meta.url));
        if (!fs.lstatSync(name).isFile()) throw new Error('Invalid public asset');
        return [route, { body: fs.readFileSync(name), type }];
    }));
    return http.createServer((req, res) => {
        const host = req.headers.host || '';
        const origin = req.headers.origin;
        const common = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'same-origin',
            'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https://cdn.pixabay.com https://pixabay.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" };
        const fail = status => { res.writeHead(status, common); res.end(); };
        if (!/^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(host) ||
            (origin && origin !== 'http://' + host)) return fail(403);
        if (req.url?.startsWith('/api/')) {
            Promise.resolve(gateway(req, res)).catch(() => {
                if (!res.headersSent) fail(500); else res.destroy();
            });
            return;
        }
        if (!['GET', 'HEAD'].includes(req.method)) return fail(405);
        const asset = files.get(req.url);
        if (!asset) return fail(404);
        res.writeHead(200, { ...common, 'Content-Type': asset.type, 'Content-Length': asset.body.length });
        res.end(req.method === 'HEAD' ? undefined : asset.body);
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const port = Number(process.argv[2] || 8789);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local port');
    const server = createPixabayServer();
    server.on('error', () => { console.error('Unable to start local image server'); process.exitCode = 1; });
    server.listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
}
