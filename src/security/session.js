const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const Repository = require('../repositories/repository');
const { loadActor, error } = require('./access');
const state = require('./session-state');
const throttle = require('./login-throttle');

const production = () => process.env.ENVIRONMENT === 'production' || process.env.NODE_ENV === 'production';
const cookieOptions = () => ({ httpOnly: true, secure: production(), sameSite: 'lax', path: '/' });
function sendError(res, err, fallback) {
    if (Number.isInteger(err.status) && err.status >= 400 && err.status < 500) return res.status(err.status).json({ message: err.message });
    console.error(fallback, { name: err.name, code: err.code });
    return res.status(500).json({ message: fallback });
}
const badCredentials = () => error(401, 'Usuario o contraseña incorrectos');
// Comparar también cuando el usuario no existe, sin guardar contraseñas ficticias.
let dummyHash;
function sessionData(user) {
    const { id, role, team_id, team_ids, scope, permissions, first_name, manageable_roles } = user;
    return { user_id: id, role, team_id, team_ids, scope, permissions, first_name, manageable_roles };
}
function validPassword(value) {
    return typeof value === 'string' && value.length >= 8 && Buffer.byteLength(value, 'utf8') <= 72 && !value.includes('\0');
}
function validLoginPassword(value) {
    return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value, 'utf8') <= 72 && !value.includes('\0');
}
async function login(req, res) {
    let permit, success = false;
    res.set('Cache-Control', 'no-store');
    try {
        const { nick_name, password } = req.body || {};
        if (typeof nick_name !== 'string' || !nick_name.trim() || nick_name.trim().length > 128 || !validLoginPassword(password)) throw badCredentials();
        permit = throttle.enter(nick_name.trim());
        if (!permit.allowed) {
            res.set('Retry-After', String(permit.retry));
            return res.status(429).json({ message: 'Demasiados intentos. Espera un momento y vuelve a intentar.' });
        }
        const users = await Repository.query('users', [['nick_name', '==', nick_name.trim()]], null, 2);
        const user = users.length === 1 ? users[0] : null;
        if (state.isBlocked(user)) throw badCredentials();
        if (!dummyHash) dummyHash = bcrypt.hashSync('IUC-DUMMY-CREDENTIAL-NOT-A-USER', 10);
        const validHash = typeof user?.password === 'string' && /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(user.password);
        const correct = await bcrypt.compare(password, validHash ? user.password : dummyHash);
        if (!user || !validHash || !correct) {
            if (user?.state === 'active') {
                await Repository.mutateUserSecurity(user.id, current => {
                    if (!current || current.state !== 'active' || current.password !== user.password || state.isBlocked(current)) return { patch: null, result: false };
                    return { patch: { login_guard: state.nextFailure(current) }, result: true };
                });
            }
            throw badCredentials();
        }
        const actor = await loadActor(user);
        if (!actor) throw badCredentials();
        const fresh = state.newSession();
        // La transacción impide que un login concurrente resucite credenciales ya revocadas.
        const created = await Repository.mutateUserSecurity(user.id, current => {
            if (!current || current.state !== 'active' || current.password !== user.password ||
                state.version(current) !== actor.auth_version || state.isBlocked(current)) return { patch: null, result: false };
            const previous = state.liveSessions(current).slice(-(state.MAX_SESSIONS - 1));
            return { patch: { active_sessions: [...previous, fresh.entry], login_guard: null }, result: true };
        });
        if (!created) throw badCredentials();
        const token = jwt.sign({ id: actor.id, av: actor.auth_version, sid: fresh.sid }, process.env.JWT_SECRET, { expiresIn: '8h', algorithm: 'HS256' });
        res.cookie('token', token, { ...cookieOptions(), maxAge: state.SESSION_MS });
        success = true;
        return res.json(sessionData(actor));
    } catch (e) { return sendError(res, e, 'Fallo al iniciar sesión'); }
    finally { if (permit?.allowed) permit.release(success); }
}
async function logout(req, res) {
    res.set('Cache-Control', 'no-store');
    let payload;
    try { payload = state.verifySessionToken(req.cookies?.token); } catch { }
    try {
        if (payload) await Repository.mutateUserSecurity(payload.id, user => {
            if (!user || state.version(user) !== payload.av) return { patch: null, result: false };
            const live = state.liveSessions(user), remaining = live.filter(s => s.key !== state.sessionHash(payload.sid));
            return remaining.length === live.length ? { patch: null, result: false } : { patch: { active_sessions: remaining }, result: true };
        });
        res.clearCookie('token', cookieOptions());
        return res.json({ message: 'Sesión cerrada correctamente' });
    } catch (e) { return sendError(res, e, 'No se pudo cerrar la sesión. Intenta nuevamente.'); }
}
async function logoutAll(req, res) {
    try {
        const result = await Repository.mutateUserSecurity(req.user.id, user => {
            if (!state.sessionIsActive(user, req.sessionToken)) return { patch: null, result: false };
            return { patch: { active_sessions: [], auth_version: state.version(user) + 1 }, result: true };
        }, { user: req.user, description: 'logout all sessions' });
        if (!result) throw error(401, 'Sesión terminada');
        res.clearCookie('token', cookieOptions());
        return res.json({ message: 'Todas tus sesiones se cerraron. Inicia sesión nuevamente.' });
    } catch (e) { return sendError(res, e, 'No se pudieron cerrar las sesiones'); }
}
async function password(req, res) {
    try {
        const { current_password, new_password } = req.body || {};
        if (!validPassword(new_password)) throw error(400, 'La contraseña requiere al menos 8 caracteres y máximo 72 bytes');
        if (!validLoginPassword(current_password)) throw error(400, 'Contraseña actual incorrecta');
        const user = await Repository.getById(req.user.id, 'users');
        if (!user || !await bcrypt.compare(current_password, user.password)) throw error(400, 'Contraseña actual incorrecta');
        if (current_password === new_password) throw error(400, 'Elige una contraseña distinta de la actual');
        const hash = await bcrypt.hash(new_password, 10);
        const changed = await Repository.mutateUserSecurity(user.id, current => {
            if (!current || current.password !== user.password || !state.sessionIsActive(current, req.sessionToken)) return { patch: null, result: false };
            return { patch: { password: hash, active_sessions: [], login_guard: null, auth_version: state.version(current) + 1, updatedAt: new Date() }, result: true };
        }, { user: req.user, description: 'change password' });
        if (!changed) throw error(409, 'Tu sesión o contraseña cambió. Inicia sesión nuevamente.');
        res.clearCookie('token', cookieOptions());
        return res.json({ message: 'Contraseña actualizada. Inicia sesión nuevamente.' });
    } catch (e) { return sendError(res, e, 'Fallo al actualizar contraseña'); }
}
async function resetPassword(target, temporary, actor) {
    const hash = await bcrypt.hash(temporary, 10);
    const changed = await Repository.mutateUserSecurity(target.id, current => {
        if (!current || current.role === 'admin' || current.role !== target.role || current.team_id !== target.team_id) return { patch: null, result: false };
        return { patch: { password: hash, active_sessions: [], login_guard: null, auth_version: state.version(current) + 1, updatedAt: new Date() }, result: true };
    }, { user: actor, description: 'reset password' });
    if (!changed) throw error(409, 'El usuario cambió. Actualiza la consulta.');
}
module.exports = { login, logout, logoutAll, password, resetPassword, sessionData, validPassword };
