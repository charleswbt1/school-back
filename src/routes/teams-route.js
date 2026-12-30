const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const TeamDto = require('../dto/team-dto');
const { isAdmin, ensureTeam, record, error, sendError } = require('../security/access');
router.get('', auth, async (req, res) => {
    try {
        const { id, state } = req.query;
        if (id) { ensureTeam(req.user, id); return res.json([Repository.formatDates(await record('teams', id))]); }
        const filters = state ? [['state', '==', state]] : [];
        const data = isAdmin(req.user) ? await Repository.query('teams', filters) : await Repository.queryInChunks('teams', 'id', req.user.team_ids, filters);
        return res.json(data.map(d => Repository.formatDates(d)));
    } catch (e) { return sendError(res, e); }
});
router.post('', auth, async (req, res) => {
    try {
        return res.status(201).json(Repository.formatDates(await Repository.create(new TeamDto(req.body), 'teams', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
router.patch('', auth, async (req, res) => {
    try {
        ensureTeam(req.user, req.query.id);
        const body = new TeamDto(req.body);
        if (!isAdmin(req.user) && body.stripe_id !== undefined) throw error(403, 'No puedes modificar la cuenta de Stripe');
        return res.json(Repository.formatDates(await Repository.update(req.query.id, body, 'teams', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
module.exports = router;
