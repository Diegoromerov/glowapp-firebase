// backend/src/tests/websocketHeartbeat.test.js
// Caracteriza el latido ping/pong del WebSocket del dashboard, necesario porque
// el proxy de Railway corta conexiones inactivas (~60 s) y el dashboard dejaba
// de recibir reservas nuevas hasta reconectar.
const http = require('http');
const WebSocket = require('ws');
const { initWebSocketServer } = require('../services/websocketService');

describe('WebSocket dashboard — latido ping/pong', () => {
  let server;
  let wss;
  let port;

  beforeAll((done) => {
    server = http.createServer();
    wss = initWebSocketServer(server);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      done();
    });
  });

  afterAll((done) => {
    try { wss.close(); } catch (_) {}
    server.close(done);
  });

  test('responde pong a un ping del cliente', (done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/chat`);
    const timer = setTimeout(() => {
      ws.close();
      done(new Error('timeout esperando pong'));
    }, 3000);

    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'ping' }));
    });
    ws.on('message', (raw) => {
      const data = JSON.parse(raw.toString());
      if (data.type === 'pong') {
        clearTimeout(timer);
        ws.close();
        done();
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      done(err);
    });
  });
});
