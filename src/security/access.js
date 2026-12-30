const Repository = require('../repositories/repository');
const { permissionSet, defaults, scopes, reserved, hasPermission } = require('./permissions');
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('/') && value === value.trim();
const uniqueIds = values => [...new Set((Array.isArray(values) ? values : []).filter(validId))];
const isAdmin = user => user.role === 'admin';
const canTeam = (user, teamId) => isAdmin(user) || validId(teamId) && user.team_ids.includes(teamId);
function error(status, message) { return Object.assign(new Error(message), { status }); }
function sendError(res, err, fallback = 'No se pudo completar la solicitud') {
    if (err.status) return res.status(err.status).json({ message: err.message });
    console.error(fallback, err);
    return res.status(500).json({ message: fallback });
}
async function loadActor(user) {
    if (!user || user.state !== 'active' || !validId(user.id) || !validId(user.team_id) || !validId(user.role)) return null;
    const role = isAdmin(user) ? defaults.admin : await Repository.getById(user.role, 'roles');
    // Sin documento de rol activo no se conceden permisos. El script seed crea los roles existentes.
    if (!role || (!isAdmin(user) && (role.state !== 'active' || !scopes.includes(role.scope)))) return null;
    return {
        id: user.id, role: user.role, team_id: user.team_id,
        first_name: user.first_name, scope: role.scope,
        team_ids: uniqueIds([user.team_id, ...uniqueIds(user.access_team_ids)]),
        permissions: isAdmin(user) ? [...permissionSet] : [...new Set((Array.isArray(role.permissions) ? role.permissions : []).filter(p => permissionSet.has(p) && !reserved.has(p)))],
        manageable_roles: uniqueIds(role.manageable_roles).filter(r => r !== 'admin'),
        auth_version: Number.isSafeInteger(user.auth_version) ? user.auth_version : 0
    };
}
function ensurePermission(actor, permission) {
    if (!hasPermission(actor, permission)) throw error(403, 'No tienes permiso para esta operación');
}
async function record(collection, id) {
    if (!validId(id)) throw error(400, 'Identificador no válido');
    const data = await Repository.getById(id, collection);
    if (!data) throw error(404, 'Registro no encontrado');
    return data;
}
function ensureTeam(actor, teamId) {
    if (!canTeam(actor, teamId)) throw error(403, 'No tienes acceso al equipo');
}
async function canCourse(actor, course) {
    if (!course) return false;
    if (isAdmin(actor)) return true;
    if (!canTeam(actor, course.team_id)) return false;
    if (actor.scope === 'team') return true;
    if (actor.scope === 'coordinator') return course.coordinator_id === actor.id;
    if (actor.scope === 'teacher') return course.teacher_id === actor.id;
    if (actor.scope === 'adviser') return course.adviser_id === actor.id;
    if (actor.scope === 'self') {
        return (await Repository.query('students', [['user_id', '==', actor.id], ['course_id', '==', course.id]], null, 1)).length > 0;
    }
    return false;
}
async function courseFor(actor, id) {
    const course = await record('courses', id);
    if (!await canCourse(actor, course)) throw error(403, 'No tienes acceso al curso');
    return course;
}
async function studentFor(actor, id) {
    const student = await record('students', id);
    const course = await courseFor(actor, student.course_id);
    if (!isAdmin(actor) && student.team_id !== course.team_id) throw error(403, 'Inscripción sin equipo válido');
    if (actor.scope === 'self' && student.user_id !== actor.id) throw error(403, 'No tienes acceso al alumno');
    return student;
}
async function findCourses(actor, filters = [], fields = []) {
    if (isAdmin(actor)) return Repository.query('courses', filters, null, null, fields);
    if (actor.scope === 'self') {
        const students = await Repository.query('students', [['user_id', '==', actor.id]], null, null, ['course_id']);
        const projection = fields.length ? [...new Set([...fields, 'team_id'])] : [];
        const courses = await Repository.queryInChunks('courses', 'id', students.map(s => s.course_id), filters, projection);
        return courses.filter(c => canTeam(actor, c.team_id));
    }
    const field = { coordinator: 'coordinator_id', teacher: 'teacher_id', adviser: 'adviser_id' }[actor.scope];
    if (field) filters = [...filters, [field, '==', actor.id]];
    return Repository.queryInChunks('courses', 'team_id', actor.team_ids, filters, fields);
}
// Una sola dimensión "in" por consulta. Elige la estrategia con menos consultas
// sin leer usuarios de equipos ajenos ni cuentas de roles que no se solicitaron.
async function findUsersByRoles(actor, roleIds, filters = [], fields = [], teamId = null) {
    const roles = uniqueIds(roleIds).filter(id => isAdmin(actor) || id !== 'admin');
    if (teamId) ensureTeam(actor, teamId);
    if (!roles.length) return [];
    if (isAdmin(actor)) {
        const scoped = teamId ? [...filters, ['team_id', '==', teamId]] : filters;
        return Repository.queryInChunks('users', 'role', roles, scoped, fields);
    }
    const teams = teamId ? [teamId] : uniqueIds(actor.team_ids);
    if (!teams.length) return [];
    const byTeam = teams.length * Math.ceil(roles.length / 30) <= roles.length * Math.ceil(teams.length / 30);
    const keys = byTeam ? teams : roles;
    const rows = [];
    // Un grupo a la vez: queryInChunks ya limita su propia concurrencia.
    for (const key of keys) {
        const result = byTeam
            ? await Repository.queryInChunks('users', 'role', roles, [...filters, ['team_id', '==', key]], fields)
            : await Repository.queryInChunks('users', 'team_id', teams, [...filters, ['role', '==', key]], fields);
        for (const user of result) rows.push(user);
    }
    return rows;
}

async function findStudents(actor, filters = [], fields = []) {
    if (isAdmin(actor)) return Repository.query('students', filters, null, null, fields);
    if (actor.scope === 'team') return Repository.queryInChunks('students', 'team_id', actor.team_ids, filters, fields);
    if (actor.scope === 'self') return Repository.queryInChunks('students', 'team_id', actor.team_ids, [...filters, ['user_id', '==', actor.id]], fields);
    if (actor.scope === 'coordinator') return Repository.queryInChunks('students', 'team_id', actor.team_ids, [...filters, ['coordinator_id', '==', actor.id]], fields);
    const courses = await findCourses(actor, [], ['team_id']);
    return Repository.queryInChunks('students', 'course_id', courses.map(c => c.id), filters, fields);
}
async function userFor(actor, id, manage = false) {
    const target = await record('users', id);
    if (isAdmin(actor)) return target;
    if (target.id === actor.id && !manage) return target;
    if (target.role === 'admin' || (manage && !actor.manageable_roles.includes(target.role))) throw error(403, 'No tienes acceso al usuario');
    ensureTeam(actor, target.team_id);
    if (actor.scope === 'self') throw error(403, 'No tienes acceso al usuario');
    // Personal institucional pertenece al equipo; alumnos se encuentran por inscripción.
    if (actor.scope !== 'team' && (target.role === 'student' || (await Repository.getById(target.role, 'roles'))?.scope === 'self')) {
        const students = await findStudents(actor, [['user_id', '==', id]]);
        if (!students.length) throw error(403, 'No tienes acceso al alumno');
    }
    return target;
}
function publicUser(user) {
    const fields = ['id', 'nick_name', 'role', 'first_name', 'last_name', 'second_last_name', 'curp', 'phone', 'email', 'image', 'state', 'team_id', 'createdAt', 'updatedAt'];
    return Object.fromEntries(fields.filter(k => user[k] !== undefined).map(k => [k, user[k]]));
}
module.exports = { validId, uniqueIds, isAdmin, canTeam, ensureTeam, hasPermission, ensurePermission, loadActor, error, sendError, record, canCourse, courseFor, studentFor, findCourses, findUsersByRoles, findStudents, userFor, publicUser };
