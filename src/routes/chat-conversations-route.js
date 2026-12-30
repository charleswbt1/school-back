const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const ChatConversationDto = require('../dto/chat-conversation-dto');
const { isAdmin, findCourses, canTeam, record, error, sendError } = require('../security/access');
const { byTeam } = require('../security/resource-scope');
const repositoryName = 'chat-conversations';
const name = u => [u.first_name, u.last_name, u.second_last_name].filter(Boolean).join(' ');
function contact(u, c) { return { id: u.id, name: name(u), role: u.role, image: u.image || null, course: { id: c.id, name: c.name, date_init: c.date_init } }; }
async function availableContacts(actor) {
    const courses = await findCourses(actor);
    const contacts = [];
    const students = await Repository.queryInChunks('students', 'course_id', courses.map(c => c.id), [['state', '==', 'active']]);
    const userIds = [...students.map(s => s.user_id), ...courses.flatMap(c => [c.coordinator_id, c.teacher_id, c.adviser_id])];
    const users = await Repository.queryInChunks('users', 'id', userIds, [['state', '==', 'active']]);
    const map = new Map(users.map(u => [u.id, u]));
    const byCourse = new Map();
    for (const s of students) { if (!byCourse.has(s.course_id)) byCourse.set(s.course_id, []); byCourse.get(s.course_id).push(s.user_id); }
    for (const c of courses) {
        const ids = new Set([...(byCourse.get(c.id) || []), c.teacher_id, c.coordinator_id, c.adviser_id]);
        for (const id of ids) { const u = map.get(id); if (u && id !== actor.id) contacts.push(contact(u, c)); }
    }
    if (isAdmin(actor) || ['team', 'coordinator'].includes(actor.scope)) {
        const [personnel, selfRoles] = await Promise.all([byTeam(actor, 'users', [['state', '==', 'active']]), Repository.query('roles', [['scope', '==', 'self']])]);
        const studentRoles = new Set(selfRoles.map(r => r.id));
        for (const u of personnel) if (u.id !== actor.id && !studentRoles.has(u.role) && u.role !== 'admin') contacts.push(contact(u, { id: u.team_id, name: 'IUC' }));
    }
    return contacts;
}
router.get('/contacts', auth, async (req, res) => {
    try {
        const contacts = await availableContacts(req.user);
        return res.json(contacts.sort((a, b) => a.course.name.localeCompare(b.course.name, 'es') || a.name.localeCompare(b.name, 'es')));
    } catch (e) { return sendError(res, e); }
});
router.post('', auth, async (req, res) => {
    try {
        const { name: groupName = '', type = 'direct', course_id, participant_ids = [] } = req.body;
        if (!Array.isArray(participant_ids) || !['direct', 'group'].includes(type) || typeof groupName !== 'string') throw error(400, 'Conversación inválida');
        const ids = [...new Set([...participant_ids, req.user.id])];
        if (type === 'direct' && ids.length !== 2 || type === 'group' && (ids.length < 3 || ids.length > 30 || !groupName.trim())) throw error(400, 'Participantes o nombre inválidos');
        const contacts = (await availableContacts(req.user)).filter(c => c.course.id === course_id);
        if (ids.some(id => id !== req.user.id && !contacts.some(c => c.id === id))) throw error(403, 'Participante fuera de alcance');
        const course = contacts[0]?.course;
        if (!course) throw error(403, 'Curso sin acceso');
        const courseEntity = await Repository.getById(course_id, 'courses');
        const teamId = courseEntity?.team_id || course_id;
        if (!canTeam(req.user, teamId)) throw error(403, 'Equipo fuera de alcance');
        const conversations = await Repository.query(repositoryName, [['participant_ids', 'array-contains', req.user.id], ['type', '==', type], ['course.id', '==', course_id]]);
        const previous = conversations.find(c => c.participant_ids.length === ids.length && ids.every(id => c.participant_ids.includes(id)));
        if (previous) return res.json(Repository.formatDates(previous));
        const users = await Repository.queryInChunks('users', 'id', ids);
        const participants = ids.map(id => { const u = users.find(u => u.id === id); if (!u) throw error(404, 'Participante no encontrado'); return { id, name: name(u), role: u.role, image: u.image || null }; });
        const data = new ChatConversationDto({ name: type === 'group' ? groupName.trim() : '', type, course, participant_ids: ids, participants, last_message: null, unread_count: Object.fromEntries(ids.map(id => [id, 0])) });
        data.team_id = teamId;
        return res.status(201).json(Repository.formatDates(await Repository.create(data, repositoryName, { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
router.get('', auth, async (req, res) => {
    try {
        const filters = isAdmin(req.user) ? [] : [['participant_ids', 'array-contains', req.user.id]];
        if (req.query.course_id) filters.push(['course.id', '==', req.query.course_id]);
        if (req.query.type) filters.push(['type', '==', req.query.type]);
        const data = await Repository.query(repositoryName, filters, { field: 'updatedAt', direction: 'desc' });
        return res.json(data.filter(c => isAdmin(req.user) || canTeam(req.user, c.team_id)).map(c => Repository.formatDates(c)));
    } catch (e) { return sendError(res, e); }
});
module.exports = router;
