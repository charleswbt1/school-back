const express = require('express');
const router = express.Router();
const auth = require('../config/auth-middleware');
const Repository = require('../repositories/repository');
const RoleDto = require('../dto/role-dto');
const { permissions, permissionSet, defaults, scopes, reserved } = require('../security/permissions');
const { isAdmin, validId, record, error, sendError } = require('../security/access');

function validateRole(body) {
    const dto = new RoleDto(body);
    if (typeof dto.name !== 'string' || !dto.name.trim() || dto.name.length > 100 ||
        typeof dto.description !== 'string' || dto.description.length > 500 ||
        !scopes.includes(dto.scope) || !['active', 'inactive'].includes(dto.state) ||
        !Array.isArray(dto.permissions) || dto.permissions.some(p => !permissionSet.has(p) || reserved.has(p)) ||
        !Array.isArray(dto.manageable_roles) || dto.manageable_roles.some(r => !validId(r) || r === 'admin')) {
        throw error(400, 'Configuración de rol no válida');
    }
    dto.permissions = [...new Set(dto.permissions)];
    dto.manageable_roles = [...new Set(dto.manageable_roles)];
    return dto;
}
router.get('/catalog', auth, (req, res) => res.json({ permissions: permissions.filter(p => !reserved.has(p)), scopes }));
router.get('/assignable', auth, async (req, res) => {
    try {
        const roles = await Repository.query('roles', [['state', '==', 'active']]);
        return res.json(roles.filter(r => r.id !== 'admin' && (isAdmin(req.user) || req.user.manageable_roles.includes(r.id))).map(r => ({ id: r.id, name: r.name, scope: r.scope })));
    } catch (e) { return sendError(res, e); }
});
router.get('', auth, async (req, res) => {
    try {
        const roles = await Repository.query('roles');
        return res.json([{ id: 'admin', ...defaults.admin, state: 'active', protected: true }, ...roles.filter(r => r.id !== 'admin').map(r => Repository.formatDates(r))]);
    } catch (e) { return sendError(res, e); }
});
router.post('', auth, async (req, res) => {
    try {
        const id = req.body.id;
        if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]{1,39}$/.test(id) || Object.hasOwn(defaults, id)) throw error(400, 'Identificador reservado o inválido');
        const dto = validateRole(req.body);
        const ref = Repository.getCollection('roles').doc(id);
        try { await ref.create({ ...dto, id, createdAt: new Date(), updatedAt: new Date() }); }
        catch (e) { if (e.code === 6 || e.code === 'already-exists') throw error(409, 'El rol ya existe'); throw e; }
        await Repository.saveAudit({ user: req.user }, 'roles', 'create', id);
        return res.status(201).json({ ...dto, id });
    } catch (e) { return sendError(res, e); }
});
router.patch('', auth, async (req, res) => {
    try {
        const id = req.query.id;
        if (id === 'admin') throw error(403, 'El administrador está protegido');
        const existing = await record('roles', id);
        const allowed = ['name', 'description', 'scope', 'permissions', 'manageable_roles', 'state'];
        const patch = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
        const dto = validateRole({ ...existing, ...patch });
        return res.json(Repository.formatDates(await Repository.update(id, dto, 'roles', { user: req.user })));
    } catch (e) { return sendError(res, e); }
});
module.exports = router;
