// Defensa CSRF para las operaciones autenticadas por cookie y el inicio/cierre
// de sesión. Solo se aceptan orígenes explícitamente configurados. Stripe se
// verifica por firma y debe poder llamar al webhook sin cabeceras de navegador.
function requireTrustedOrigin(allowedOrigins) {
    return function trustedOrigin(req, res, next) {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        const path = req.originalUrl.split('?')[0];
        if (req.method === 'POST' && /^\/api\/webhook\/stripe\/?$/i.test(path)) return next();
        const origin = req.headers.origin;
        if (origin !== undefined) {
            if (typeof origin === 'string' && allowedOrigins.has(origin)) return next();
        } else {
            const referer = req.headers.referer;
            if (typeof referer === 'string') {
                try { if (allowedOrigins.has(new URL(referer).origin)) return next(); } catch { }
            }
        }
        return res.status(403).json({ message: 'Origen de la solicitud no autorizado' });
    };
}
module.exports = { requireTrustedOrigin };
