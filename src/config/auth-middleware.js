const Repository = require('../repositories/repository');
const { loadActor, hasPermission, isAdmin } = require('../security/access');
const { permissionFor } = require('../security/request-policy');
const { verifySessionToken, sessionIsActive } = require('../security/session-state');

async function authenticateToken(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const token = req.cookies?.token;
    if (!token) return res.status(401).json({ message: 'Token requerido' });
    let payload;
    try { payload = verifySessionToken(token); }
    catch { return res.status(401).json({ message: 'Token inválido o expirado' }); }
    try {
        // Se usa el mismo documento de usuario que ya se consultaba para los permisos.
        const user = await Repository.getById(payload.id, 'users');
        if (!sessionIsActive(user, payload)) return res.status(401).json({ message: 'Sesión terminada o usuario deshabilitado' });
        req.user = await loadActor(user);
        if (!req.user) return res.status(401).json({ message: 'Sesión terminada o usuario deshabilitado' });
        req.sessionToken = payload;
        const permission = permissionFor(req);
        if (permission === undefined || permission === 'admin' && !isAdmin(req.user) ||
            permission !== null && permission !== 'admin' && !hasPermission(req.user, permission)) {
            return res.status(403).json({ message: 'No tienes permiso para esta operación' });
        }
        return next();
    } catch (err) {
        console.error('Validar sesión:', err.message);
        return res.status(503).json({ message: 'No se pudo verificar la sesión' });
    }
}
module.exports = authenticateToken;
