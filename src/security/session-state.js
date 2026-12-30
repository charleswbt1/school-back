const { randomBytes, createHash } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { validId } = require('./access');

const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_SESSIONS = 8;
const WINDOW_MS = 10 * 60 * 1000;
const COOLDOWN_MS = 5 * 60 * 1000;
const MAX_FAILURES = 6;
const sessionHash = id => createHash('sha256').update(id).digest('hex');
const version = user => Number.isSafeInteger(user?.auth_version) ? user.auth_version : 0;
const validSessionId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{43}$/.test(id);

function verifySessionToken(token) {
    if (typeof token !== 'string' || token.length > 4096) throw new Error('Token inválido');
    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (!payload || !validId(payload.id) || !validSessionId(payload.sid) ||
        !Number.isSafeInteger(payload.av) || !Number.isSafeInteger(payload.exp)) throw new Error('Token inválido');
    return payload;
}
function liveSessions(user, now = Date.now()) {
    return (Array.isArray(user?.active_sessions) ? user.active_sessions : [])
        .filter(s => s && typeof s.key === 'string' && /^[a-f0-9]{64}$/.test(s.key) && Number.isSafeInteger(s.expires_at) && s.expires_at > now)
        .sort((a, b) => a.expires_at - b.expires_at);
}
function sessionIsActive(user, payload, now = Date.now()) {
    if (!user || !payload || user.state !== 'active' || payload.id !== user.id || version(user) !== payload.av ||
        !validSessionId(payload.sid) || payload.exp * 1000 <= now) return false;
    const key = sessionHash(payload.sid);
    return liveSessions(user, now).some(s => s.key === key);
}
function newSession(now = Date.now()) {
    const sid = randomBytes(32).toString('base64url');
    return { sid, entry: { key: sessionHash(sid), created_at: now, expires_at: now + SESSION_MS } };
}
function isBlocked(user, now = Date.now()) {
    return Number(user?.login_guard?.blocked_until || 0) > now;
}
function nextFailure(user, now = Date.now()) {
    const guard = user?.login_guard;
    const inWindow = guard && Number.isFinite(guard.window_start) && now - guard.window_start < WINDOW_MS &&
        !(guard.blocked_until && guard.blocked_until <= now);
    const failures = (inWindow ? Math.max(0, Number(guard.failures) || 0) : 0) + 1;
    return { window_start: inWindow ? guard.window_start : now, failures, blocked_until: failures >= MAX_FAILURES ? now + COOLDOWN_MS : 0 };
}
module.exports = { SESSION_MS, MAX_SESSIONS, version, sessionHash, verifySessionToken, liveSessions, sessionIsActive, newSession, isBlocked, nextFailure };
