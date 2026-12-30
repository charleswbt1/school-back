const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { requireTrustedOrigin } = require('./src/security/request-origin');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 3000;
const production = process.env.ENVIRONMENT === 'production' || process.env.NODE_ENV === 'production';
if (!process.env.JWT_SECRET) throw new Error('Configura JWT_SECRET antes de iniciar el API');
if (Buffer.byteLength(process.env.JWT_SECRET, 'utf8') < 32) console.warn('JWT_SECRET debe ser aleatorio y de alta entropía. Programa una rotación segura.');
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (production) res.set('Strict-Transport-Security', 'max-age=31536000');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
});

// Lista explícita de orígenes autorizados (separados por comas).
const configuredOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

if (!configuredOrigins.length) {
  throw new Error('Configura ALLOWED_ORIGINS antes de iniciar el API');
}

const allowedOrigins = new Set(configuredOrigins.map(value => {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) ||
    url.username || url.password || url.pathname !== '/' ||
    url.search || url.hash || value.includes('*')) {
    throw new Error('ALLOWED_ORIGINS debe contener únicamente orígenes HTTP/HTTPS válidos');
  }
  return url.origin;
}));

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    const error = new Error('Origen no permitido por CORS');
    error.status = 403;
    return callback(error);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));
app.use('/api', requireTrustedOrigin(allowedOrigins));
app.use(express.json({
  limit: '1mb', verify(req, res, buffer) {
    if (/^\/api\/webhook\/stripe\/?$/i.test(req.originalUrl.split('?')[0])) req.rawBody = Buffer.from(buffer);
  }
}));
app.use(cookieParser());

const routesPath = path.join(__dirname, 'src', 'routes');

fs.readdirSync(routesPath)
  .filter(file => file.endsWith('.js'))
  .forEach(file => {
    const routeName = file.replace('-route.js', '');
    const route = require(path.join(routesPath, file));
    app.use(`/api/${routeName}`, route);
  });

app.get('', (req, res) => {
  res.status(200).json({ message: 'API is running' });
});

// No exponer trazas ni detalles del parser al cliente.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error('Error de solicitud:', err.message);
  res.status(status).json({ message: status === 403 ? 'Origen no permitido' : status === 413 ? 'Solicitud demasiado grande' : status === 400 ? 'Solicitud no válida' : 'No se pudo completar la solicitud' });
});

app.listen(port, () => {
  console.log(`🚀 Server running on port ${port}`);
});
