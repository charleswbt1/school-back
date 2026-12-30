const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const { randomBytes } = require('crypto');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const csv = require('csv-parser');
const { Readable } = require('stream');
const Repository = require('../repositories/repository');
const UserDto = require('../dto/user-dto');
const StudentDto = require('../dto/student-dto');
const authenticateToken = require('../config/auth-middleware');
const session = require('../security/session');
const { isAdmin, validId, uniqueIds, ensureTeam, userFor, findStudents, courseFor, publicUser, record, error, sendError } = require('../security/access');

const { scopes } = require('../security/permissions');
const repositoryName = 'users';
const profileFields = ['first_name', 'last_name', 'second_last_name', 'curp', 'phone', 'email', 'image'];
const pick = (obj, fields) => Object.fromEntries(fields.filter(k => Object.hasOwn(obj, k)).map(k => [k, obj[k]]));
const responseUser = (entity, actor) => Repository.formatDates({
    ...publicUser(entity), ...(isAdmin(actor) ? { access_team_ids: uniqueIds(entity.access_team_ids) } : {})
});
async function validateAssignedRole(actor, role) {
    if (role === 'admin' || !validId(role)) throw error(403, 'No se puede asignar este rol');
    const target = await record('roles', role);
    if (target.state !== 'active' || !isAdmin(actor) && !actor.manageable_roles.includes(role)) throw error(403, 'No puedes asignar este rol');
}
router.post('', authenticateToken, async (req, res) => {
    try {
        const body = req.body || {};
        await validateAssignedRole(req.user, body.role);
        const teamId = body.team_id || req.user.team_id;
        ensureTeam(req.user, teamId);
        await record('teams', teamId);
        if (!session.validPassword(body.password) || typeof body.nick_name !== 'string' || !body.nick_name.trim()) throw error(400, 'Usuario y contraseña válidos requeridos (mínimo 8 caracteres)');
        const nickName = body.nick_name.trim();
        const unique = await Repository.validUnique('nick_name', nickName);
        if (!unique.valid) throw error(409, 'El nombre de usuario ya existe');
        if (body.curp) {
            const same = await Repository.query('users', [['curp', '==', body.curp.trim()], ['role', '==', body.role]], null, 1);
            if (same.length) throw error(409, 'El CURP ya está registrado');
        }
        const data = new UserDto({ ...pick(body, profileFields), nick_name: nickName, password: await bcrypt.hash(body.password, 10), role: body.role, team_id: teamId, state: 'active', access_team_ids: [] });
        const entity = await Repository.create(data, repositoryName, { user: req.user });
        return res.status(201).json(responseUser(entity, req.user));
    } catch (e) { return sendError(res, e, 'Fallo al registrar usuario'); }
});
router.get('', authenticateToken, async (req, res) => {
    try {
        const { id, role, state, scope } = req.query;
        if (scope !== undefined && !scopes.includes(scope)) throw error(400, 'Alcance no válido');
        if (id) return res.json([responseUser(await userFor(req.user, id), req.user)]);
        if (!role && !state && scope === undefined && req.query.all !== 'true') return res.json([responseUser(await record('users', req.user.id), req.user)]);
        if (req.user.scope === 'self') throw error(403, 'No puedes consultar otros usuarios');
        const filters = [];
        if (role) filters.push(['role', '==', role]);
        if (state) filters.push(['state', '==', state]);
        let data;
        if (scope !== undefined) {
            // Resolver roles primero y limitar las lecturas de Firestore a esos roles.
            const scopedRoles = await Repository.query('roles', [['scope', '==', scope]]);
            const ids = [...new Set(scopedRoles.map(r => r.id).filter(validId))];
            if (role && !ids.includes(role) || !ids.length) return res.json([]);
            if (role) {
                data = isAdmin(req.user)
                    ? await Repository.query('users', filters)
                    : await Repository.queryInChunks('users', 'team_id', req.user.team_ids, filters);
            } else if (isAdmin(req.user)) {
                data = await Repository.queryInChunks('users', 'role', ids, filters);
            } else {
                // Evitar combinar dos filtros in: siempre filtramos los equipos antes de leer.
                data = [];
                for (const roleId of ids) {
                    data.push(...await Repository.queryInChunks('users', 'team_id', req.user.team_ids, [...filters, ['role', '==', roleId]]));
                }
            }
        } else {
            data = isAdmin(req.user) ? await Repository.query('users', filters) : await Repository.queryInChunks('users', 'team_id', req.user.team_ids, filters);
        }
        if (!isAdmin(req.user)) {
            data = data.filter(u => u.role !== 'admin');
            if (req.user.scope !== 'team' && (scope === undefined || scope === 'self')) {
                const [scopedStudents, selfRoles] = await Promise.all([findStudents(req.user), Repository.query('roles', [['scope', '==', 'self']])]);
                const scopedIds = new Set(scopedStudents.map(s => s.user_id));
                const studentRoles = new Set(selfRoles.map(r => r.id));
                data = data.filter(u => !studentRoles.has(u.role) || scopedIds.has(u.id));
            }
        }
        return res.json(data.map(u => responseUser(u, req.user)));
    } catch (e) { return sendError(res, e, 'Fallo al consultar usuario'); }
});
// El directorio institucional excluye cuentas de alcance personal.
router.get('/directory', authenticateToken, async (req, res) => {
    try {
        const actor = req.user;
        if (actor.scope === 'self') throw error(403, 'No puedes consultar otros usuarios');
        const { team_id, role, state } = req.query;
        if (team_id !== undefined) {
            if (!validId(team_id)) throw error(400, 'Equipo no válido');
            ensureTeam(actor, team_id);
        }
        if (role !== undefined && !validId(role)) throw error(400, 'Rol no válido');
        if (state !== undefined && !['active', 'inactive'].includes(state)) throw error(400, 'Estado no válido');
        const [catalog, teams] = await Promise.all([
            Repository.query('roles'),
            isAdmin(actor) ? Repository.query('teams') : Repository.queryInChunks('teams', 'id', actor.team_ids)
        ]);
        const roles = catalog.filter(r => validId(r.id) && r.id !== 'admin' && scopes.includes(r.scope) && r.scope !== 'self')
            .map(r => ({ id: r.id, name: r.name || r.id, scope: r.scope }));
        if (isAdmin(actor)) roles.push({ id: 'admin', name: 'Administrador', scope: 'global' });
        const ids = roles.filter(r => !role || r.id === role).map(r => r.id);
        const filters = state ? [['state', '==', state]] : [];
        let users = [];
        if (isAdmin(actor)) {
            if (team_id) filters.push(['team_id', '==', team_id]);
            users = await Repository.queryInChunks('users', 'role', ids, filters);
        } else {
            for (const roleId of ids) {
                users.push(...await Repository.queryInChunks('users', 'team_id', team_id ? [team_id] : actor.team_ids,
                    [...filters, ['role', '==', roleId]]));
            }
        }
        return res.json({
            users: users.filter(u => ids.includes(u.role) && (isAdmin(actor) || actor.team_ids.includes(u.team_id)) && (!team_id || u.team_id === team_id))
                .map(u => responseUser(u, actor)),
            roles,
            teams: teams.filter(t => isAdmin(actor) || actor.team_ids.includes(t.id)).map(t => ({ id: t.id, name: t.name || t.id }))
        });
    } catch (e) { return sendError(res, e, 'Fallo al consultar el directorio institucional'); }
});
router.patch('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const own = id === req.user.id;
        const target = await userFor(req.user, id, !own);
        const fields = own ? profileFields : [...profileFields, 'state'];
        const forbidden = Object.keys(req.body || {}).filter(k => !fields.includes(k));
        if (forbidden.length) throw error(400, 'Campos no permitidos: ' + forbidden.join(', '));
        if (target.role === 'admin' && !own) throw error(403, 'El administrador está protegido');
        const patch = pick(req.body, fields);
        if (patch.state && !['active', 'inactive'].includes(patch.state)) throw error(400, 'Estado no válido');
        const entity = await Repository.update(id, patch, repositoryName, { user: req.user });
        return res.json(responseUser(entity, req.user));
    } catch (e) { return sendError(res, e, 'Fallo al actualizar usuario'); }
});
router.patch('/access', authenticateToken, async (req, res) => {
    try {
        const target = await record('users', req.query.id);
        if (target.role === 'admin' || target.id === req.user.id) throw error(403, 'El administrador está protegido');
        const body = req.body || {};
        if (Object.keys(body).some(k => !['role', 'team_id', 'access_team_ids'].includes(k))) throw error(400, 'Campo no permitido');
        const role = body.role ?? target.role;
        await validateAssignedRole(req.user, role);
        const teamId = body.team_id ?? target.team_id;
        if (!validId(teamId)) throw error(400, 'Equipo no válido');
        if (body.access_team_ids !== undefined && (!Array.isArray(body.access_team_ids) || body.access_team_ids.some(id => !validId(id)))) throw error(400, 'Equipos adicionales no válidos');
        const extras = uniqueIds(body.access_team_ids ?? target.access_team_ids).filter(id => id !== teamId);
        await Promise.all([teamId, ...extras].map(id => record('teams', id)));
        const updated = await Repository.update(target.id, { role, team_id: teamId, access_team_ids: extras }, 'users', { user: req.user, description: 'access updated' });
        return res.json(responseUser(updated, req.user));
    } catch (e) { return sendError(res, e, 'Fallo al actualizar acceso'); }
});
router.post('/login', session.login);
router.post('/logout', session.logout);
router.post('/password', authenticateToken, session.password);
router.post('/reset-password', authenticateToken, async (req, res) => {
    try {
        const target = await userFor(req.user, req.body.user_id, true);
        if (target.role === 'admin') throw error(403, 'El administrador está protegido');
        const temporary = randomBytes(12).toString('base64url');
        await Repository.update(target.id, { password: await bcrypt.hash(temporary, 10), auth_version: (target.auth_version || 0) + 1 }, 'users', { user: req.user, description: 'reset password' });
        return res.json({ user_id: target.id, temporary_password: temporary, message: 'Contraseña restablecida' });
    } catch (e) { return sendError(res, e, 'Fallo al restablecer contraseña'); }
});
router.post("/import/students", authenticateToken, upload.single("reqFile"), async (req, res) => {
    try {
        if (!req.file) throw error(400, "Archivo requerido");
        const rows = [];
        const course = await courseFor(req.user, req.body.course_id);
        if (!isAdmin(req.user) && !req.user.manageable_roles.includes("student")) throw error(403, "No puedes registrar alumnos");
        const content = await Repository.getById(course.content_id, "contents");

        Readable
            .from(req.file.buffer)
            .pipe(csv())
            .on("data", row => rows.push(row))
            .on("end", async () => {
                let created = 0;
                const credentials = [];
                const errors = [];

                for (const [index, row] of rows.entries()) {
                    try {
                        const nickName = generateNickName(row.firstName, row.lastName, row.secondLastName, row.curp);
                        const exists = await Repository.query("users", [["nick_name", "==", nickName]]);
                        if (exists.length) {
                            errors.push({
                                row: index + 2,
                                error: "nickName ya registrado"
                            });
                            continue;
                        }
                        const temporary = randomBytes(12).toString('base64url');
                        const userDto = new UserDto({
                            nick_name: nickName,
                            password: await bcrypt.hash(temporary, 10),
                            role: "student",
                            first_name: row.firstName,
                            last_name: row.lastName,
                            second_last_name: row.secondLastName,
                            curp: row.curp,
                            phone: row.phone,
                            email: row.email,
                            image: "",
                            state: "active",
                            team_id: course.team_id
                        })
                        const user = await Repository.create(userDto, "users");

                        const studentDto = new StudentDto({
                            school_id: "",
                            user_id: user.id,
                            course_id: course.id,
                            team_id: course.team_id,
                            adviser_id: course.adviser_id,
                            coordinator_id: course.coordinator_id,
                            image: course.image,
                            course_name: course.name,
                            total_modules: content.modules.length,
                            total_cost: course.cost,
                            modules_completed: 0,
                            cost_completed: 0,
                            average: 0,
                            payments: [],
                            documents: [],
                            notes: [],
                            jobs: []
                        })
                        await Repository.create(studentDto, "students");
                        created++;
                        credentials.push({ nick_name: nickName, temporary_password: temporary });
                    } catch (error) {
                        console.error('import student:', error);
                        errors.push({
                            row: index + 2,
                            error: error.message
                        });
                    }
                }
                res.json({
                    total: rows.length,
                    created,
                    credentials,
                    errors
                });
            });
    } catch (error) {
        return sendError(res, error, 'Fallo al importar alumnos');
    }
});
function generateNickName(firstName, lastName, secondLastName, curp) {
    const names = firstName.trim().toLowerCase().split(/\s+/);
    let nick = names[0];

    if (names.length > 1) {
        nick += names[1][0];
    }

    if (lastName) {
        nick += lastName.trim()[0].toLowerCase();
    }
    if (secondLastName) {
        nick += secondLastName.trim()[0].toLowerCase();
    }
    if (curp && curp.length >= 6) {
        nick += curp.substring(4, 6);
    }
    return nick;
}

module.exports = router;