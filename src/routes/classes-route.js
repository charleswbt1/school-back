const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const ClassesDto = require('../dto/classes-dto');
const { courseFor, findCourses, record, error, sendError } = require('../security/access');
const { examFor } = require('../security/resource-scope');
async function dataFor(user, body, course) {
    const content = await record('contents', course.content_id);
    if (!(content.modules || []).some(m => m.id === body.module_id)) throw error(400, 'Módulo no pertenece al curso');
    for (const job of body.jobs || []) if (typeof job.link === 'string' && job.link.startsWith('EXA_')) await examFor(user, job.link);
    return new ClassesDto({ ...body, team_id: course.team_id, course_id: course.id, content_id: course.content_id, teacher_id: course.teacher_id });
}
router.post('', auth, async (req, res) => {
    try {
        const course = await courseFor(req.user, req.body.course_id);
        return res.status(201).json(Repository.formatDates(await Repository.create(await dataFor(req.user, req.body, course), 'classes', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
router.get('', auth, async (req, res) => {
    try {
        let data;
        if (req.query.id) {
            const entity = await record('classes', req.query.id); await courseFor(req.user, entity.course_id); data = [entity];
        } else {
            const filters = [];
            if (req.query.module_id) filters.push(['module_id', '==', req.query.module_id]);
            if (req.query.teacher_id) filters.push(['teacher_id', '==', req.query.teacher_id]);
            const courses = req.query.course_id ? [await courseFor(req.user, req.query.course_id)] : await findCourses(req.user);
            data = await Repository.queryInChunks('classes', 'course_id', courses.map(c => c.id), filters);
        }
        return res.json(data.map(d => Repository.formatDates(d)));
    } catch (e) { return sendError(res, e); }
});
router.patch('', auth, async (req, res) => {
    try {
        const existing = await record('classes', req.query.id);
        const course = await courseFor(req.user, existing.course_id);
        const data = await dataFor(req.user, { ...existing, ...req.body, module_id: existing.module_id }, course);
        return res.json(Repository.formatDates(await Repository.update(existing.id, data, 'classes', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
module.exports = router;
