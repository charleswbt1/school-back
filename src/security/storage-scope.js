const Repository = require('../repositories/repository');
const { courseFor, studentFor, hasPermission, error } = require('./access');
function pathParts(path) {
    if (typeof path !== 'string' || path.length > 500 || !path || path.split('/').some(p => !p || p === '.' || p === '..' || !/^[\p{L}\p{N}_. -]+$/u.test(p))) throw error(400, 'Ruta de archivo no válida');
    return path.split('/');
}
function bucketPath(url, bucket) {
    let parsed;
    try { parsed = new URL(url); } catch { throw error(400, 'URL no válida'); }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'storage.googleapis.com' || !parsed.pathname.startsWith('/' + bucket.name + '/')) throw error(400, 'El archivo no pertenece al bucket');
    const value = decodeURIComponent(parsed.pathname.slice(bucket.name.length + 2));
    pathParts(value);
    return value;
}
async function authorizePath(actor, path, { file = false } = {}) {
    const parts = pathParts(path);
    if (file) parts.pop();
    if (parts[0] === 'courses') {
        const course = await courseFor(actor, parts[1]);
        if (parts.length === 4) {
            const student = await studentFor(actor, parts[2]);
            if (student.course_id !== course.id) throw error(403, 'Archivo fuera de alcance');
            if (parts[3] === 'payment') {
                if (!hasPermission(actor, 'payments.create') && !hasPermission(actor, 'payments.delete')) throw error(403, 'Sin permiso de pagos');
            } else if (!hasPermission(actor, 'documents.create') && !hasPermission(actor, 'documents.delete')) throw error(403, 'Sin permiso de documentos');
        } else if (parts.length === 3) {
            if (!['jobs', 'materials'].includes(parts[2]) || !hasPermission(actor, 'classes.update') && !hasPermission(actor, 'classes.create')) throw error(403, 'Sin permiso de clases');
        } else throw error(400, 'Ruta inválida');
    } else if (parts[0] === 'squad' && parts.length === 2) {
        // Catálogo compartido: controlar la operación, no el equipo.
        const squads = await Repository.query('squads', [['cct', '==', parts[1]]]);
        const permission = file || squads.length ? 'squads.update' : 'squads.create';
        if (!hasPermission(actor, permission)) throw error(403, 'Sin permiso de escuelas');
    } else throw error(403, 'Ruta de archivo fuera de alcance');
}
module.exports = { bucketPath, authorizePath };
