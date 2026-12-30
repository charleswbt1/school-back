const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const SquadDto = require('../dto/squad-dto');
const { record, sendError } = require('../security/access');

const repositoryName = 'squads';

// Catálogo global. auth aplica los permisos de request-policy.js.
// Si algún documento antiguo tiene team_id, no se usa ni se expone.
function formatSquad(entity) {
    const { team_id, ...data } = entity;
    return Repository.formatDates(data);
}

router.post('', auth, async (req, res) => {
    try {
        const entity = await Repository.create(
            new SquadDto(req.body),
            repositoryName,
            { user: req.user }
        );
        return res.status(201).json(formatSquad(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo al registrar escuela');
    }
});

router.get('', auth, async (req, res) => {
    try {
        const { id, state } = req.query;
        const entities = id
            ? [await record(repositoryName, id)]
            : await Repository.query(
                repositoryName,
                state ? [['state', '==', state]] : []
            );

        return res.status(200).json(entities.map(formatSquad));
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar escuelas');
    }
});

router.patch('', auth, async (req, res) => {
    try {
        const existing = await record(repositoryName, req.query.id);

        const entity = await Repository.update(
            existing.id,
            new SquadDto(req.body),
            repositoryName,
            { user: req.user }
        );

        return res.status(200).json(formatSquad(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo al actualizar escuela');
    }
});

module.exports = router;
