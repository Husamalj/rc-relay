'use strict';
const http = require('http');
const { WebSocketServer } = require('ws');

const server = http.createServer((_, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Remote Control Relay — OK');
});

const wss = new WebSocketServer({ server });

// rooms[passcode] = { host: WebSocket|null, client: WebSocket|null }
const rooms = new Map();

function getRoom(passcode) {
  if (!rooms.has(passcode)) rooms.set(passcode, { host: null, client: null });
  return rooms.get(passcode);
}

wss.on('connection', (ws) => {
  let role = null;
  let passcode = null;

  ws.on('message', (data, isBinary) => {
    // Before role is established, expect a JSON handshake
    if (!role) {
      if (isBinary) { ws.close(4400, 'Expected text handshake'); return; }
      try {
        const msg = JSON.parse(data.toString());
        passcode = msg.passcode;
        if (!passcode) { ws.close(4400, 'No passcode'); return; }
        const room = getRoom(passcode);

        if (msg.type === 'register') {
          // Desktop registering as host
          role = 'host';
          if (room.host?.readyState === 1) room.host.close(1001, 'Replaced');
          room.host = ws;
          ws.send(JSON.stringify({ type: 'host_ready' }));
          if (room.client?.readyState === 1) {
            ws.send(JSON.stringify({ type: 'client_connected' }));
            room.client.send(JSON.stringify({ type: 'auth_ok' }));
          }

        } else if (msg.type === 'auth') {
          // Phone registering as client
          role = 'client';
          if (room.client?.readyState === 1) room.client.close(1001, 'Replaced');
          room.client = ws;
          if (room.host?.readyState === 1) {
            ws.send(JSON.stringify({ type: 'auth_ok' }));
            room.host.send(JSON.stringify({ type: 'client_connected' }));
          } else {
            ws.send(JSON.stringify({ type: 'waiting_for_host' }));
          }

        } else {
          ws.close(4400, 'Unknown type');
        }
      } catch {
        ws.close(4400, 'Bad handshake');
      }
      return;
    }

    // Role established — forward all messages to the peer
    const room = rooms.get(passcode);
    if (!room) return;
    const peer = role === 'host' ? room.client : room.host;
    if (peer?.readyState === 1) {
      peer.send(data, { binary: isBinary });
    }
  });

  ws.on('close', () => {
    if (!passcode) return;
    const room = rooms.get(passcode);
    if (!room) return;
    const peer = role === 'host' ? room.client : room.host;
    if (role === 'host') room.host = null;
    else if (role === 'client') room.client = null;
    if (!room.host && !room.client) rooms.delete(passcode);
    else if (peer?.readyState === 1) {
      const type = role === 'host' ? 'host_disconnected' : 'client_disconnected';
      peer.send(JSON.stringify({ type }));
    }
  });

  ws.on('error', () => {});
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`[relay] listening on port ${PORT}`));
