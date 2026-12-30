// Protección complementaria por instancia: protege CPU y nombres inexistentes.
// Los intentos fallidos de cuentas existentes se controlan además en Firestore.
const { createHash } = require('node:crypto');
const WINDOW = 5 * 60 * 1000, MAX_NAMES = 10000, MAX_ATTEMPTS = 12, MAX_IN_FLIGHT = 8;
const attempts = new Map();
let running = 0, lastSweep = 0;
function enter(nickname, now = Date.now()) {
    if (now - lastSweep > 60000) {
        for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
        lastSweep = now;
    }
    const key = createHash('sha256').update(nickname.toLowerCase()).digest('hex');
    let entry = attempts.get(key);
    if (entry && entry.until <= now) { attempts.delete(key); entry = null; }
    if (running >= MAX_IN_FLIGHT) return { allowed: false, retry: 2 };
    if (!entry && attempts.size >= MAX_NAMES) return { allowed: false, retry: 60 };
    if (entry && entry.count >= MAX_ATTEMPTS) return { allowed: false, retry: Math.max(1, Math.ceil((entry.until - now) / 1000)) };
    if (!entry) { entry = { count: 0, until: now + WINDOW }; attempts.set(key, entry); }
    entry.count++; running++;
    let released = false;
    return {
        allowed: true, release(success = false) {
            if (released) return;
            released = true; running--;
            if (success && attempts.get(key) === entry) attempts.delete(key);
        }
    };
}
module.exports = { enter };
