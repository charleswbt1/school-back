const jwt = require('jsonwebtoken');
const Repository = require('../repositories/repository');
const { loadActor, validId, hasPermission, isAdmin } = require('../security/access');
const { permissionFor } = require('../security/request-policy');

async function authenticateToken(req, res, next) {
    const token = req.cookies?.token;
    if (!token) return res.status(401).json({ message: 'Token requerido' });
    let payload;
    try {
        payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
        if (!validId(payload.id)) throw new Error('ID inválido');
    } catch {
        return res.status(401).json({ message: 'Token inválido o expirado' });
    }
    try {
        req.user = await loadActor(await Repository.getById(payload.id, 'users'));
        if (!req.user || (payload.av ?? 0) !== req.user.auth_version) {
            return res.status(401).json({ message: 'Sesión terminada o usuario deshabilitado' });
        }
        const permission = permissionFor(req);
        if (permission === undefined || permission === 'admin' && !isAdmin(req.user) ||
            permission !== null && permission !== 'admin' && !hasPermission(req.user, permission)) {
            return res.status(403).json({ message: 'No tienes permiso para esta operación' });
        }
        res.set('Cache-Control', 'no-store');
        return next();
    } catch (err) {
        console.error('Validar sesión:', err.message);
        return res.status(503).json({ message: 'No se pudo verificar la sesión' });
    }
}
module.exports = authenticateToken;
