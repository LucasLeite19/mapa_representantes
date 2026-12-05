const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer(async (req, res) => {
  let reqPath;
  try {
    reqPath = decodeURI(req.url.split('?')[0]);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Requisição inválida');
    return;
  }

  // Proxy transparente para API do IBGE no ambiente local (elimina bloqueios de CORS)
  if (reqPath.startsWith('/api/ibge/')) {
    const targetUrl = 'https://servicodados.ibge.gov.br/api/' + reqPath.replace(/^\/api\/ibge\//, '') + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');
    try {
      const ibgeRes = await fetch(targetUrl);
      const data = await ibgeRes.arrayBuffer();
      res.writeHead(ibgeRes.status, {
        'Content-Type': ibgeRes.headers.get('content-type') || 'application/json',
        'Access-Control-Allow-Origin': '*'
      });
      res.end(Buffer.from(data));
      return;
    } catch (err) {
      console.error('[Proxy IBGE] Falha na consulta:', err);
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Erro ao consultar o serviço de dados geográficos.');
      return;
    }
  }

  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  // Bloqueia acesso a arquivos ocultos (.env, .git, etc.)
  const segments = reqPath.split('/').filter(Boolean);
  if (segments.some(seg => seg.startsWith('.'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acesso proibido');
    return;
  }

  const resolvedRoot = path.resolve(ROOT);
  const filePath = path.resolve(resolvedRoot, '.' + reqPath);

  // Segurança contra directory traversal
  if (!filePath.startsWith(resolvedRoot + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acesso proibido');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo não encontrado');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Access-Control-Allow-Origin': '*'
    });

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Ambiente de Teste rodando em: http://localhost:${PORT}`);
});
