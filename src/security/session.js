const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const Repository = require('../repositories/repository');
const { loadActor, error, sendError } = require('./access');
const cookieOptions = () => ({
    httpOnly: true, secure: process.env.ENVIRONMENT === 'production',
    sameSite: 'lax', path: '/'
});
function sessionData(user) {
    const { id, role, team_id, team_ids, scope, permissions, first_name, manageable_roles } = user;
    return { user_id: id, role, team_id, team_ids, scope, permissions, first_name, manageable_roles };
}
function validPassword(value) {
    return typeof value === 'string' && value.length >= 8 && Buffer.byteLength(value, 'utf8') <= 72;
}
async function login(req, res) {
    try {
        const { nick_name, password } = req.body || {};
        if (typeof nick_name !== 'string' || typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 72) throw error(401, 'Usuario o contraseña incorrectos');
        const users = await Repository.query('users', [['nick_name', '==', nick_name.trim()]], null, 2);
        const user = users.length === 1 ? users[0] : null;
        if (!user || typeof user.password !== 'string' || !await bcrypt.compare(password, user.password)) throw error(401, 'Usuario o contraseña incorrectos');
        const actor = await loadActor(user);
        if (!actor) throw error(401, 'Usuario o contraseña incorrectos');
        const token = jwt.sign({ id: actor.id, av: actor.auth_version }, process.env.JWT_SECRET, { expiresIn: '8h', algorithm: 'HS256' });
        res.set('Cache-Control', 'no-store');
        res.cookie('token', token, { ...cookieOptions(), maxAge: 8 * 60 * 60 * 1000 });
        return res.json(sessionData(actor));
    } catch (e) { return sendError(res, e, 'Fallo al iniciar sesión'); }
}
function logout(req, res) {
    res.clearCookie('token', cookieOptions());
    return res.json({ message: 'Sesión cerrada correctamente' });
}
async function password(req, res) {
    try {
        const { current_password, new_password } = req.body || {};
        if (!validPassword(new_password)) throw error(400, 'La contraseña requiere al menos 8 caracteres y máximo 72 bytes');
        const user = await Repository.getById(req.user.id, 'users');
        if (!user || typeof current_password !== 'string' || !await bcrypt.compare(current_password, user.password)) throw error(400, 'Contraseña actual incorrecta');
        const hash = await bcrypt.hash(new_password, 10);
        await Repository.update(user.id, { password: hash, auth_version: req.user.auth_version + 1 }, 'users', { user: req.user, description: 'change password' });
        res.clearCookie('token', cookieOptions());
        return res.json({ message: 'Contraseña actualizada. Inicia sesión nuevamente.' });
    } catch (e) { return sendError(res, e, 'Fallo al actualizar contraseña'); }
}
module.exports = { login, logout, password, sessionData, validPassword };
