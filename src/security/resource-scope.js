const Repository = require('../repositories/repository');
const { isAdmin, canTeam, ensureTeam, courseFor, studentFor, findCourses, findStudents, record, error, validId } = require('./access');
async function byTeam(actor, collection, filters = []) {
    return isAdmin(actor) ? Repository.query(collection, filters) : Repository.queryInChunks(collection, 'team_id', actor.team_ids, filters);
}
async function teamRecord(actor, collection, id) {
    const entity = await record(collection, id);
    ensureTeam(actor, entity.team_id);
    return entity;
}
async function contentFor(actor, id, write = false) {
    const content = await teamRecord(actor, 'contents', id);
    if (isAdmin(actor) || actor.scope === 'team' || actor.scope === 'coordinator' && content.coordinator_id === actor.id) return content;
    if (!write && (await findCourses(actor, [['content_id', '==', id]])).length) return content;
    throw error(403, 'No tienes acceso al contenido');
}
async function examFor(actor, id, write = false) {
    const exam = await teamRecord(actor, 'exams', id);
    if (isAdmin(actor) || actor.scope === 'team' ||
        actor.scope === 'coordinator' && exam.coordinator_id === actor.id ||
        actor.scope === 'teacher' && exam.teacher_id === actor.id) return exam;
    // La relación tema/examen se comprueba con los módulos de los cursos autorizados.
    if (!write && actor.scope === 'self') {
        const courses = await findCourses(actor);
        const classes = await Repository.queryInChunks('classes', 'course_id', courses.map(c => c.id));
        if (classes.some(c => (c.jobs || []).some(job => job.link === id))) return exam;
    }
    throw error(403, 'No tienes acceso al examen');
}
async function conversationFor(actor, id) {
    const conv = await record('chat-conversations', id);
    if (!isAdmin(actor) && !(conv.participant_ids || []).includes(actor.id)) throw error(403, 'No perteneces a esta conversación');
    if (!isAdmin(actor) && !canTeam(actor, conv.team_id)) throw error(403, 'No tienes acceso al equipo');
    return conv;
}
function protectFields(body, fields) {
    if (Object.keys(body || {}).some(key => fields.includes(key))) throw error(400, 'No se permite cambiar campos de pertenencia');
}
async function verifyCourseAssignments(actor, data) {
    const coordinator = await record('users', data.coordinator_id);
    const teamId = coordinator.team_id;
    ensureTeam(actor, teamId);
    for (const id of [data.teacher_id, data.adviser_id].filter(Boolean)) {
        const user = await record('users', id);
        if (user.team_id !== teamId) throw error(403, 'El personal asignado debe pertenecer al equipo del curso');
    }
    const content = await record('contents', data.content_id);
    if (content.team_id !== teamId) throw error(403, 'El contenido no pertenece al equipo del curso');
    return teamId;
}
module.exports = { byTeam, teamRecord, contentFor, examFor, conversationFor, protectFields, verifyCourseAssignments };
