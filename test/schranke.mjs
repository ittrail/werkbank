// Kleine Web-App mit derselben Passwortschranke wie eine geschützte Sitebin-Seite: node test/schranke.mjs <Port> <Passwort>
import http from 'node:http';

const [port, password] = process.argv.slice(2);
http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/_sitebin/unlock') {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const good = new URLSearchParams(body).get('password') === password;
      res.writeHead(303, { location: '/', ...(good ? { 'set-cookie': 'frei=1; Path=/' } : {}) }).end();
    });
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(/frei=1/.test(req.headers.cookie ?? '')
    ? '<title>Aufgeschlossen</title><h1>Inhalt</h1>'
    : '<title>Gesperrt</title><form method="post" action="/_sitebin/unlock"><input name="password" type="password"><button>Weiter</button></form>');
}).listen(Number(port), '127.0.0.1');
