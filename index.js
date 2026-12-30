const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const cookieParser = require('cookie-parser');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 3000;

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
    console.error('Origen bloqueado por CORS', origin);
    const error = new Error('Origen no permitido por CORS');
    error.status = 403;
    return callback(error);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb', verify(req, res, buffer) {
  if (/^\/api\/webhook\/stripe\/?$/i.test(req.originalUrl.split('?')[0])) req.rawBody = Buffer.from(buffer);
} }));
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

app.listen(port, () => {
  console.log(`🚀 Server running on port ${port}`);
});
