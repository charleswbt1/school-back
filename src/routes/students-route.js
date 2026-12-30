const express = require('express');
const { createHash } = require('node:crypto');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Utils = require('../config/utils.js');
const { getBucket } = require('../config/firebase');
const Repository = require('../repositories/repository.js');
const StudentDto = require('../dto/student-dto.js');

const repositoryName = 'students';
const { bucketPath } = require('../security/storage-scope');
function requireStudentPath(url, student, kind) {
    const path = bucketPath(url, getBucket());
    const prefix = `courses/${student.course_id}/${student.id}/`;
    if (!path.startsWith(prefix) || kind === 'payment' && !path.startsWith(prefix + 'payment/')) throw accessError(403, 'Archivo de otro alumno');
    return path;
}
const { validId, courseFor, studentFor, findStudents, findCourses, record, ensureTeam, isAdmin, hasPermission, error: accessError, sendError } = require('../security/access');


router.post('', authenticateToken, async (req, res) => {
    const { user_id, course_id, adviser_id } = req.body;
    try {
        const course = await courseFor(req.user, course_id);
        const user = await record('users', user_id);
        ensureTeam(req.user, user.team_id);
        if (user.team_id !== course.team_id || user.role === 'admin' || req.user.scope === 'self' && user_id !== req.user.id) throw accessError(403, 'Usuario fuera del alcance del curso');
        if (adviser_id && adviser_id !== course.adviser_id) { const adviser = await record('users', adviser_id); if (adviser.team_id !== course.team_id) throw accessError(403, 'Asesor de otro equipo'); }
        const student = await Repository.query(
            'students',
            [
                ['user_id', '==', user_id],
                ['course_id', '==', course_id]
            ]
        );
        if (student.length > 0) {
            return res.status(201).json({
                id: student[0].id,
                user_id: student[0].user_id
            });
        }
        const content = await Repository.getById(course.content_id, 'contents');
        const studentDto = new StudentDto({
            school_id: '',
            state: 'pending',
            user_id: user_id,
            course_id: course_id,
            team_id: course.team_id,
            adviser_id: adviser_id || course.adviser_id,
            coordinator_id: course.coordinator_id,
            image: course.image,
            course_name: course.name,
            total_modules: content.modules?.length || 0,
            total_cost: course.cost,
            modules_completed: 0,
            cost_completed: 0,
            average: 0,
            payments: [],
            documents: [],
            notes: [],
            jobs: []
        });
        const newStudent = await Repository.create(
            studentDto, repositoryName, { user: req.user }
        );
        res.status(201).json({
            id: newStudent.id,
            user_id: newStudent.user_id
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al registrar alumno');
    }
});
router.get('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const state = req.query.state;
        const courseId = req.query.course_id;
        var entities;
        if (id) {
            const entity = await studentFor(req.user, id);
            entities = [entity];
        } else {
            const filters = [];
            if (state) {
                filters.push(['state', '==', state]);
            }
            if (courseId) {
                filters.push(['course_id', '==', courseId]);
                filters.push(['state', '==', 'active']);
            }
            entities = await findStudents(req.user, filters);
        }
        res.status(200).json(entities.map(entity => { const data = { ...entity }; if (!hasPermission(req.user, 'payments.read') && entity.user_id !== req.user.id) { delete data.payments; delete data.cost_completed; } return Repository.formatDates(data); }));
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar alumno');
    }
});
router.patch('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        await studentFor(req.user, id);
        const allowed = ['school_id', 'state'];
        if (Object.keys(req.body).some(k => !allowed.includes(k))) throw accessError(400, 'Campo no permitido; usa la operación correspondiente');
        const entity = await Repository.update(
            id, req.body, repositoryName, { user: req.user }
        );
        res.status(200).json(Utils.formatDates(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo al actualizar alumno');
    }
});
router.delete('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const entity = await studentFor(req.user, id);
        if (!entity) {
            return res.status(404).json({ message: 'Estudiante no encontrado' });
        }
        entity.documents.forEach(async document => {
            if (document.url && !document.url.includes('stripe.jpg')) {
                await deleteFile(document.url, entity);
            }
        });
        await Repository.delete(
            id, repositoryName, { user: req.user }
        );
        res.status(200).json({ message: 'Estudiante eliminado exitosamente' });
    } catch (error) {
        return sendError(res, error, 'Fallo al borrar alumno');
    }
});

router.get('/courses', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const entities = await findStudents(req.user, [['user_id', '==', userId]]);
        res.status(200).json(entities.map(entity => ({
            course_id: entity.course_id,
            course_name: entity.course_name,
            id: entity.id,
            image: entity.image
        })));
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar los cursos del alumno');
    }
});
// Comunidad: únicamente datos necesarios para el directorio, sin pagos ni documentos.
const communityMonths = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const communityMonth = value => {
    const text = String(value ?? '').trim().toUpperCase();
    const index = communityMonths.indexOf(text);
    const n = Number(text);
    return index >= 0 ? index + 1 : Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
};
const communityName = user => [user?.first_name, user?.last_name, user?.second_last_name].filter(Boolean).join(' ').trim();
const communityText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const communityCourseFields = ['team_id', 'coordinator_id', 'name', 'year', 'month'];
const communityNameFields = ['first_name', 'last_name', 'second_last_name'];
async function communityCourses(actor, { team_id, coordinator_id, course_id } = {}) {
    const filters = [];
    if (team_id) ensureTeam(actor, team_id);
    // Acotar la consulta de cursos en la base antes de cargar los metadatos.
    if (team_id && isAdmin(actor)) filters.push(['team_id', '==', team_id]);
    if (course_id) {
        try {
            const course = await courseFor(actor, course_id);
            return (!team_id || course.team_id === team_id) && (!coordinator_id || course.coordinator_id === coordinator_id)
                ? [course] : [];
        } catch (e) {
            if (e.status === 403 || e.status === 404) return [];
            throw e;
        }
    }
    if (coordinator_id && actor.scope !== 'coordinator') filters.push(['coordinator_id', '==', coordinator_id]);
    if (coordinator_id && actor.scope === 'coordinator' && coordinator_id !== actor.id) return [];
    const narrowedActor = team_id && !isAdmin(actor) ? { ...actor, team_ids: [team_id] } : actor;
    const courses = await findCourses(narrowedActor, filters, communityCourseFields);
    return courses.filter(c => validId(c.id) && validId(c.team_id) && (isAdmin(actor) || actor.team_ids.includes(c.team_id)) &&
        (!team_id || c.team_id === team_id) && (!coordinator_id || c.coordinator_id === coordinator_id) && (!course_id || c.id === course_id));
}
const encodeCommunityCursor = (fingerprint, group, after) =>
    Buffer.from(JSON.stringify({ v: 2, f: fingerprint, g: group, a: after })).toString('base64url');
function decodeCommunityCursor(token, fingerprint, groupCount) {
    if (token === undefined) return { g: 0, a: null };
    let cursor;
    try {
        if (typeof token !== 'string' || token.length > 600 || !/^[A-Za-z0-9_-]+$/.test(token)) throw Error();
        cursor = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
        if (!cursor || cursor.v !== 2 || !Number.isSafeInteger(cursor.g) || cursor.g < 0 ||
            (cursor.a !== null && !validId(cursor.a))) throw Error();
    } catch (_) { throw accessError(400, 'Página no válida. Actualiza la consulta.'); }
    if (cursor.f !== fingerprint || cursor.g >= groupCount) throw accessError(409, 'Los cursos o filtros cambiaron. Actualiza la consulta.');
    return cursor;
}
router.get('/community/options', authenticateToken, async (req, res) => {
    try {
        const courses = await communityCourses(req.user);
        const teamIds = [...new Set(courses.map(c => c.team_id))];
        const coordinatorIds = [...new Set(courses.map(c => c.coordinator_id).filter(validId))];
        const [teams, coordinators] = await Promise.all([
            Repository.queryInChunks('teams', 'id', teamIds, [], ['name']),
            Repository.queryInChunks('users', 'id', coordinatorIds, [], communityNameFields)
        ]);
        return res.json({
            teams: teams.map(t => ({ id: t.id, name: t.name || t.id })),
            coordinators: coordinators.map(u => ({ id: u.id, name: communityName(u) || u.id })),
            courses: courses.map(c => ({ id: c.id, name: c.name || c.id, team_id: c.team_id, coordinator_id: c.coordinator_id, year: String(c.year ?? ''), month: communityMonth(c.month) }))
        });
    } catch (e) { return sendError(res, e, 'Fallo al consultar los filtros de comunidad'); }
});
router.get('/community', authenticateToken, async (req, res) => {
    try {
        const actor = req.user;
        const { team_id, coordinator_id, course_id, year, month, state, after, q = '' } = req.query;
        const pageSize = Number(req.query.limit ?? 25);
        if (![25, 50, 100].includes(pageSize) || typeof q !== 'string' || q.length > 120 ||
            [team_id, coordinator_id, course_id].some(v => v !== undefined && !validId(v)) ||
            year !== undefined && (!/^\d{4}$/.test(String(year)) || typeof year !== 'string') ||
            month !== undefined && (typeof month !== 'string' || !communityMonth(month)) ||
            state !== undefined && !['active', 'inactive', 'pending', 'ended'].includes(state)) {
            throw accessError(400, 'Filtros o página no válidos');
        }
        const courses = (await communityCourses(actor, { team_id, coordinator_id, course_id })).filter(c =>
            (!year || String(c.year) === year) && (!month || communityMonth(c.month) === communityMonth(month)));
        const byCourse = new Map(courses.map(c => [c.id, c]));
        const ids = [...byCourse.keys()].sort();
        if (!ids.length) return res.json({ students: [], next: null, hasMore: false });
        const chunks = [];
        for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
        const query = communityText(q);
        const fingerprint = createHash('sha256').update(JSON.stringify([actor.id, actor.scope, ids, state || '', query, pageSize])).digest('hex').slice(0, 32);
        const cursor = decodeCommunityCursor(after, fingerprint, chunks.length);
        let group = cursor.g, last = cursor.a;
        const scanSize = query ? Math.max(100, pageSize) : pageSize;
        const filters = state ? [['state', '==', state]] : [];
        if (actor.scope === 'self') filters.push(['user_id', '==', actor.id]);
        const fields = ['user_id', 'course_id', 'team_id', 'state'];
        const result = [], usersMap = new Map();
        let scanned = 0, queries = 0;
        const authorized = student => {
            const course = byCourse.get(student.course_id);
            return course && student.team_id === course.team_id && validId(student.user_id) &&
                (actor.scope !== 'self' || student.user_id === actor.id);
        };
        // Orden estable: grupos de hasta 30 cursos ordenados por ID, y dentro
        // de cada grupo por ID de inscripción. No reconsultar grupos ya recorridos.
        // Se limita el trabajo incluso cuando la búsqueda no tiene coincidencias.
        while (group < chunks.length && result.length < pageSize && scanned < scanSize && queries < 8) {
            const remaining = scanSize - scanned;
            const chunk = chunks[group];
            const lookup = chunk.length === 1 ? ['course_id', '==', chunk[0]] : ['course_id', 'in', chunk];
            const candidates = await Repository.queryPage('students', [lookup, ...filters], remaining + 1, last, fields);
            queries++;
            const window = candidates.slice(0, remaining);
            const missingUsers = [...new Set(window.filter(authorized).map(s => s.user_id))].filter(id => !usersMap.has(id));
            if (missingUsers.length) {
                const users = await Repository.queryInChunks('users', 'id', missingUsers, [], communityNameFields);
                // Recordar también referencias inexistentes, solo durante la misma solicitud.
                for (const id of missingUsers) usersMap.set(id, null);
                for (const user of users) usersMap.set(user.id, user);
            }
            let consumed = 0;
            for (const student of window) {
                last = student.id;
                consumed++;
                scanned++;
                if (!authorized(student)) continue;
                const course = byCourse.get(student.course_id);
                const name = communityName(usersMap.get(student.user_id)) || 'Sin nombre';
                if (query && !communityText(name).includes(query)) continue;
                result.push({
                    id: student.id, course_id: course.id, team_id: course.team_id, coordinator_id: course.coordinator_id,
                    name, course_name: course.name, state: student.state, year: course.year, month: communityMonth(course.month)
                });
                if (result.length === pageSize) break;
            }
            if (consumed === candidates.length) {
                // Grupo agotado, incluida una consulta vacía.
                group++;
                last = null;
            }
            // Si hubo un registro de anticipación o no se consumió toda la ventana,
            // el cursor permanece en el mismo grupo justo después del último consumido.
        }
        const hasMore = group < chunks.length;
        return res.json({ students: result, next: hasMore ? encodeCommunityCursor(fingerprint, group, last) : null, hasMore });
    } catch (e) { return sendError(res, e, 'Fallo al consultar la comunidad estudiantil'); }
});

// Reutilizar el perfil de un usuario que tiene más de una inscripción, en lugar
// de leer su documento una vez por cada fila.
async function studentUsers(entities, fields) {
    const ids = [...new Set(entities.map(e => e.user_id).filter(validId))];
    const users = await Repository.queryInChunks('users', 'id', ids, [], fields);
    return new Map(users.map(u => [u.id, u]));
}

router.get('/data', authenticateToken, async (req, res) => {
    try {
        const actor = req.user;
        const scope = actor.scope;
        const courseId = req.query.course_id;
        const canReadPayments = hasPermission(actor, 'payments.read');
        const fields = ['user_id', 'team_id', 'coordinator_id', 'course_name', 'course_id', 'state', 'notes', 'adviser_id', 'date_init'];
        if (canReadPayments) fields.push('payments');
        let modulesTotal = 0, contentId = '', entities = [];

        if (courseId) {
            // No consultar toda la población antes de aplicar el filtro por curso.
            const course = await courseFor(actor, courseId);
            const content = await Repository.getById(course.content_id, 'contents');
            modulesTotal = content.modules.length;
            contentId = course.content_id;
            const filters = [['course_id', '==', courseId], ['state', '==', 'active']];
            if (!isAdmin(actor) && scope === 'self') filters.push(['user_id', '==', actor.id]);
            entities = (await Repository.query(repositoryName, filters, null, null, fields)).filter(entity =>
                isAdmin(actor) || (entity.team_id === course.team_id && (scope !== 'coordinator' || entity.coordinator_id === actor.id)));
        } else if (scope === 'adviser') {
            const today = new Date().toISOString().split('T')[0];
            const courses = (await findCourses(actor, [['state', '==', 'active']], ['team_id', 'date_init']))
                .filter(course => typeof course.date_init === 'string' && course.date_init >= today);
            const courseMap = new Map(courses.map(c => [c.id, c]));
            entities = (await Repository.queryInChunks(repositoryName, 'course_id', courses.map(c => c.id), [], fields))
                .filter(student => courseMap.get(student.course_id)?.team_id === student.team_id)
                .map(student => ({ ...student, date_init: courseMap.get(student.course_id).date_init }));
        } else {
            entities = await findStudents(actor, [], fields);
        }
        const users = await studentUsers(entities, [...communityNameFields, 'curp', 'phone']);
        const response = entities.map(entity => {
            const user = users.get(entity.user_id);
            return {
                id: entity.id,
                user_id: entity.user_id,
                curp: user?.curp,
                name: communityName(user) || 'Sin nombre',
                course_name: entity.course_name,
                course_id: entity.course_id,
                phone: user?.phone,
                state: entity.state,
                modulesTotal,
                notes: entity.notes,
                content_id: contentId,
                total_paid: canReadPayments ? (entity.payments || []).reduce((sum, payment) => sum + Number(payment.amount || 0), 0) : 0,
                adviser_id: entity.adviser_id,
                date_init: entity.date_init,
                payments: canReadPayments ? entity.payments : []
            };
        });
        res.status(200).json(response);
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar los datos del alumno');
    }
});
router.post('/bill', authenticateToken, async (req, res) => {
    const { url, amount, student_id, year, month, type, source, is_refund, extension } = req.body;
    try {
        if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
            return res.status(400).json({ message: 'Monto no válido' });
        }
        const student = await studentFor(req.user, student_id);
        if (!student) {
            return res.status(409).json({ message: 'No se encontró al estudiante' });
        }
        if (url) requireStudentPath(url, student, 'payment');
        const amountFinal = is_refund ? Number(amount) * -1 : Number(amount);

        student.payments.push({
            id: `PAY_${Date.now()}`,
            amount: amountFinal,
            type,
            source: req.user.role,
            date: new Date(),
            year: `${year}`,
            month: month,
            url,
            extension: extension === true
        });
        student.cost_completed = parseFloat(student.cost_completed) + parseFloat(amountFinal);

        if (student.state === 'pending') {
            const totalPaid = student.payments.filter(payment =>
                payment.year === year && payment.month === month
            ).reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
            const course = await Repository.getById(student.course_id, 'courses');
            const total = course.offer_cost_inscription + course.offer_cost_quota;
            if (totalPaid >= total) {
                student.state = 'active';
            }
        }

        await Repository.update(
            student_id, student, repositoryName,
            { user: req.user, description: 'save bill' }
        );
        res.status(200).json({
            message: "Registro de pago exitoso"
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al registrar pago');
    }
});
router.delete('/bill', authenticateToken, async (req, res) => {
    try {
        const { student_id, payment_id } = req.body;
        const student = await studentFor(req.user, student_id);
        const payment = student.payments.find(payment => payment.id === payment_id);
        if (!payment) throw accessError(404, 'Pago no encontrado');
        if (payment.source === 'stripe') throw accessError(400, 'Los pagos Stripe deben conciliarse mediante Stripe');

        if (payment.url && !payment.url.includes('stripe.jpg')) {
            const bucket = getBucket();
            const filePath = requireStudentPath(payment.url, student, 'payment');
            await bucket.file(filePath).delete();
        }

        student.payments = student.payments.filter(payment => payment.id != payment_id);
        await Repository.update(
            student_id, student, repositoryName,
            { user: req.user, description: 'delete bill' }
        )
        res.status(200).json({
            message: "Eliminacion de pago exitoso"
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al eliminar pago');
    }
});
router.post('/document', authenticateToken, async (req, res) => {
    const { url, type, student_id, job_id, job_score } = req.body;
    try {
        const student = await studentFor(req.user, student_id);
        if (!student) {
            return res.status(409).json({ message: 'No se encontró al estudiante' });
        }

        requireStudentPath(url, student, 'document');
        if (type === 'job') {
            if (!student.jobs) {
                student.jobs = [];
            }
            const job = student.jobs.find(job => job.id === job_id);
            if (job) {
                job.link = url;
                job.date = new Date();
            } else {
                student.jobs.push({
                    link: url,
                    date: new Date(),
                    id: job_id,
                    score: 0
                });
            }
        } else {
            student.documents.push({
                type,
                url
            });
        }

        await Repository.update(
            student_id, student, repositoryName,
            { user: req.user, description: `Registro de documento ${type}` }
        );
        res.status(200).json({
            message: `Registro de documento ${type} exitoso`
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al registrar documento');
    }
});
router.delete('/document', authenticateToken, async (req, res) => {
    try {
        const { student_id, type, job_id } = req.body;
        const student = await studentFor(req.user, student_id);
        const url = job_id
            ? student.jobs.find(job => job.id === job_id)?.link
            : student.documents.find(document => document.type === type)?.url;
        if (!url) {
            return res.status(201).json({ message: 'Documento no encontrado' });
        }

        const bucket = getBucket();
        const filePath = requireStudentPath(url, student, 'document');
        await bucket.file(filePath).delete();

        if (job_id) {
            student.jobs = student.jobs.filter(job => job.id != job_id);
        } else {
            student.documents = student.documents.filter(document => document.type != type);
        }

        await Repository.update(
            student_id, student, repositoryName,
            { user: req.user, description: `Eliminacion de documento ${type}` }
        )
        res.status(200).json({ message: "Eliminacion de documento exitoso" });
    } catch (error) {
        return sendError(res, error, 'Fallo al eliminar documento');
    }
});
router.post('/qualification', authenticateToken, async (req, res) => {
    const { module_id, qualification, student_id, state } = req.body;
    try {
        if (!Number.isFinite(Number(qualification)) || qualification <= 0 || qualification > 10) {
            return res.status(400).json({ message: 'Calificación no válida' });
        }
        const student = await studentFor(req.user, student_id);
        if (!student) {
            return res.status(409).json({ message: 'No se encontró al estudiante' });
        }
        if (!student.notes) {
            student.notes = [];
        }
        const note = student.notes.find(note => note.module_id === module_id);
        if (note) {
            note.value = Number(qualification);
            note.state = state;
        } else {
            student.notes.push({
                module_id: module_id,
                value: Number(qualification),
                state: state
            })
        }
        student.average = student.notes.length > 0
            ? student.notes.reduce((sum, note) => sum + Number(note.value || 0), 0) / student.notes.length
            : 0;
        await Repository.update(
            student_id, student, repositoryName,
            { user: req.user, description: 'registro de calificacion' }
        );

        const course = await Repository.getById(student.course_id, 'courses');
        const content = await Repository.getById(course.content_id, 'contents');
        const approvedModules = student.notes.filter(
            note => note.state === "aprobado"
        ).length;

        res.status(200).json({
            message: "Registro de calificación exitoso",
            finished: content.modules.length === approvedModules
        });
    } catch (error) {
        return sendError(res, error, 'Fallo en registrar calificación');
    }
});
router.post('/job-qualification', authenticateToken, async (req, res) => {
    const { student_id, job_id, qualification } = req.body;
    try {
        if (!Number.isFinite(Number(qualification)) || qualification < 0 || qualification > 10) {
            return res.status(400).json({ message: 'Calificación no válida' });
        }
        const student = await studentFor(req.user, student_id);
        if (!student) {
            return res.status(409).json({ message: 'No se encontró al estudiante' });
        }
        if (!student.jobs) {
            student.jobs = [];
        }
        const job = student.jobs.find(job => job.id === job_id);
        if (job) {
            job.score = Number(qualification);
        } else {
            student.jobs.push({
                link: null,
                date: new Date(),
                id: job_id,
                score: Number(qualification)
            });
        }

        await Repository.update(
            student_id, student, repositoryName,
            { user: req.user, description: 'registro calificacion de trabajo' }
        );
        res.status(200).json({
            message: "Registro de calificación de trabajo exitoso"
        });
    } catch (error) {
        return sendError(res, error, 'Fallo en registrar calificación de trabajo');
    }
});
router.get('/control', authenticateToken, async (req, res) => {
    try {
        const courseId = req.query.course_id;
        const course = await courseFor(req.user, courseId);
        const actor = req.user;
        const canReadPayments = hasPermission(actor, 'payments.read');
        const filters = [['course_id', '==', courseId]];
        if (!isAdmin(actor) && actor.scope === 'self') filters.push(['user_id', '==', actor.id]);
        const fields = ['user_id', 'team_id', 'state', 'school_id', 'adviser_id', 'documents'];
        if (canReadPayments) fields.push('payments');
        const entities = (await Repository.query(repositoryName, filters, null, null, fields)).filter(entity => isAdmin(actor) || entity.team_id === course.team_id);
        const users = await studentUsers(entities, [...communityNameFields, 'curp', 'phone', 'nick_name']);
        const students = entities.map(entity => {
            const user = users.get(entity.user_id);
            return {
                id: entity.id,
                user_id: user?.id,
                curp: user?.curp,
                name: communityName(user) || 'Sin nombre',
                first_name: user?.first_name,
                last_name: user?.last_name,
                second_last_name: user?.second_last_name,
                phone: user?.phone,
                nick_name: user?.nick_name,
                state: entity.state,
                school_id: entity.school_id,
                adviser_id: entity.adviser_id,
                payments: canReadPayments ? entity.payments || [] : [],
                documents: entity.documents || []
            };
        });
        const response = {
            course_name: course.name,
            date_init: course.date_init,
            date_end: course.date_end,
            model: course.model,
            number_quota: course.number_quota,
            content_id: course.content_id,
            students: students
        }
        res.status(200).json(response);
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar el control del alumno');
    }
});

async function deleteFile(fileUrl, student) {
    try {
        const bucket = getBucket();
        const filePath = requireStudentPath(fileUrl, student, 'document');
        await bucket.file(filePath).delete();
    } catch (error) {
        console.error('Error deleting file', fileUrl, error);
    }
}

module.exports = router;
