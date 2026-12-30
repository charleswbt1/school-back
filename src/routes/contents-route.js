const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const ContentDto = require('../dto/content-dto');
const { record, ensureTeam, findCourses, isAdmin, error, sendError } = require('../security/access');
const { contentFor, byTeam } = require('../security/resource-scope');
router.post('', auth, async (req, res) => {
    try {
        const coordinatorId = req.user.scope === 'coordinator' ? req.user.id : req.body.coordinator_id || req.user.id;
        const coordinator = await record('users', coordinatorId);
        ensureTeam(req.user, coordinator.team_id);
        const data = new ContentDto({ ...req.body, coordinator_id: coordinatorId, team_id: coordinator.team_id });
        return res.status(201).json(Repository.formatDates(await Repository.create(data, 'contents', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
router.get('', auth, async (req, res) => {
    try {
        if (req.query.id) return res.json([Repository.formatDates(await contentFor(req.user, req.query.id))]);
        let filters = req.query.state ? [['state', '==', req.query.state]] : [];
        let data;
        if (isAdmin(req.user) || req.user.scope === 'team') data = await byTeam(req.user, 'contents', filters);
        else if (req.user.scope === 'coordinator') data = await byTeam(req.user, 'contents', [...filters, ['coordinator_id', '==', req.user.id]]);
        else data = await Repository.queryInChunks('contents', 'id', (await findCourses(req.user)).map(c => c.content_id), filters);
        return res.json(data.map(d => Repository.formatDates(d)));
    } catch (e) { return sendError(res, e); }
});
router.patch('', auth, async (req, res) => {
    try {
        const existing = await contentFor(req.user, req.query.id, true);
        const data = new ContentDto({ ...existing, ...req.body, coordinator_id: existing.coordinator_id, team_id: existing.team_id });
        return res.json(Repository.formatDates(await Repository.update(existing.id, data, 'contents', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
module.exports = router;
