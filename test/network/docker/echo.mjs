import http from 'node:http';
import { createClientIpResolver } from './client-ip.mjs';
const clientIp = createClientIpResolver(['192.0.2.2/32']);
process.on('SIGTERM', () => process.exit(0));
for (const port of [3001, 3002, 3004, 8080]) {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ path: req.url, headers: req.headers, ip: clientIp(req) }));
  });
  server.on('upgrade', (req, socket) => {
    socket.end(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Test-IP: ' +
        clientIp(req) +
        '\r\n\r\n',
    );
  });
  server.listen(port, '0.0.0.0');
}
