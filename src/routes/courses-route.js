const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Utils = require('../config/utils.js');
const Repository = require('../repositories/repository.js');
const CourseDto = require('../dto/course-dto.js');

const repositoryName = 'courses';
const { isAdmin, ensureTeam, record, courseFor, studentFor, findCourses, error, sendError, canCourse } = require('../security/access');
const { verifyCourseAssignments, protectFields } = require('../security/resource-scope');

router.post('', authenticateToken, async (req, res) => {
    try {
        const request = new CourseDto(req.body);
        if (req.user.scope === 'coordinator') {
            request.coordinator_id = req.user.id;
        }
        if (!request.coordinator_id || !request.teacher_id || !request.content_id || !request.name || !request.date_init) {
            throw new Error('Faltan datos obligatorios');
        }
        request.team_id = await verifyCourseAssignments(req.user, request);
        if (req.user.scope === 'teacher' && request.teacher_id !== req.user.id || req.user.scope === 'adviser' && request.adviser_id !== req.user.id || req.user.scope === 'self') throw error(403, 'No tienes acceso al curso');
        const squad = await record('squads', request.squad_id);
        request.image = squad.logo;

        const toDay = new Date(request.date_init);
        const month = toDay.toLocaleString('es-MX', { month: 'long' }).toUpperCase();
        const year = toDay.getFullYear();
        request.month = month;
        request.year = `${year}`;
        request.cost_inscription = request.offer_cost_inscription + 500;
        request.cost_quota = request.offer_cost_quota + 1000;
        request.cost_reinscription = request.offer_cost_reinscription + 1000;
        request.cost_title = request.offer_cost_title + 10000;
        request.cost_title_two = request.offer_cost_title_two + 10000;
        const entity = await Repository.create(
            request, repositoryName, { user: req.user }
        );
        res.status(201).json(Utils.formatDates(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo al registrar curso');
    }
});
router.get('', authenticateToken, async (req, res) => {
    try {
        const filters = [];
        if (req.query.id) filters.push(['id', '==', req.query.id]);
        if (req.user.scope === 'teacher' || req.user.scope === 'adviser') filters.push(['state', '==', 'active']);
        if (req.user.scope === 'adviser') filters.push(['date_init', '>=', new Date().toISOString().split('T')[0]]);
        const entities = await findCourses(req.user, filters);
        entities.sort((a, b) => {
            const teamComparison = String(a.team_id).localeCompare(String(b.team_id));
            if (teamComparison !== 0) {
                return teamComparison;
            }
            const coordinatorComparison = String(a.coordinator_id).localeCompare(String(b.coordinator_id));
            if (coordinatorComparison !== 0) {
                return coordinatorComparison;
            }
            return new Date(a.date_init) - new Date(b.date_init);
        });
        res.status(200).json(entities);
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar curso');
    }
});
router.patch('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const existing = await courseFor(req.user, id);
        const patch = new CourseDto(req.body);
        const merged = { ...existing, ...Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined)) };
        const team = await verifyCourseAssignments(req.user, merged);
        if (team !== existing.team_id || merged.coordinator_id !== existing.coordinator_id) throw error(400, 'No se permite cambiar el equipo o coordinador desde esta operación');
        if (req.user.scope === 'teacher' && merged.teacher_id !== req.user.id || req.user.scope === 'adviser' && merged.adviser_id !== req.user.id || req.user.scope === 'self') throw error(403, 'No tienes acceso');
        const squad = await record('squads', merged.squad_id);
        patch.team_id = team;
        patch.image = squad.logo;
        const entity = await Repository.update(
            id, patch, repositoryName, { user: req.user }
        );
        res.status(200).json(Utils.formatDates(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo al actualizar curso');
    }
});
router.delete('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        await courseFor(req.user, id);
        const students = await Repository.query('students', [
            ['course_id', '==', id]
        ]);
        if (students.length > 0) {
            return res.status(409).json({ message: 'No se puede eliminar un curso que contiene estudiantes' });
        }
        await Repository.delete(
            id, repositoryName, { user: req.user }
        );
        res.status(200).json({ message: 'Curso eliminado correctamente' });
    } catch (error) {
        return sendError(res, error, 'Fallo al eliminar curso');
    }
});

router.get('/availables', async (req, res) => {
    try {
        const today = new Date().toISOString().split('T')[0];
        const filters = [
            ['state', '==', 'active'],
            ['date_init', '>=', today]
        ];
        const entities = await Repository.query(repositoryName, filters);
        const fields = ['id', 'type', 'name', 'description', 'image', 'date_init', 'date_end', 'cost_quota', 'offer_cost_quota', 'model'];
        res.json(entities.map(c => Object.fromEntries(fields.filter(k => c[k] !== undefined).map(k => [k, c[k]]))));
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar cursos disponibles');
    }
});
router.get('/detail', async (req, res) => {
    try {
        const id = req.query.id;
        const course = await record('courses', id);
        if (course.state !== 'active' || String(course.date_init) < new Date().toISOString().split('T')[0]) throw error(404, 'Curso no disponible');
        const content = await Repository.getById(course.content_id, 'contents');
        const adviser = await Repository.getById(course.adviser_id, 'users');

        res.status(200).json({
            modules: (content.modules || []).map(({ id, name, description, topics }) => ({ id, name, description, topics: (topics || []).map(({ id, name, description }) => ({ id, name, description })) })),
            adviser: { first_name: adviser.first_name, last_name: adviser.last_name, second_last_name: adviser.second_last_name, phone: adviser.phone }
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar detalles del curso');
    }
});


router.get('/student', authenticateToken, async (req, res) => {
    try {
        const studentId = req.query.student_id;
        const student = await studentFor(req.user, studentId);
        if (!isAdmin(req.user) && student.user_id !== req.user.id) throw error(403, 'Inscripción ajena');
        const course = await Repository.getById(student.course_id, 'courses');
        const content = await Repository.getById(course.content_id, 'contents');
        const user = await Repository.getById(student.user_id, 'users');
        const coordinator = await Repository.getById(course.coordinator_id, 'users');

        const payTotal = student.payments.reduce((total, payment) => total += Number(payment.amount), 0);
        const availableModules = Math.max(0, Math.floor((payTotal - 500) / 500));
        content.modules.forEach((module, index) => { module.available = index < availableModules; });

        res.status(200).json({
            student: student,
            course: course,
            content: content,
            name: `${user.first_name} ${user.last_name} ${user.second_last_name}`,
            email: user.email,
            phone: user.phone,
            contact: {
                coordinator: {
                    phone: coordinator.phone
                }
            }
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar el alumno');
    }
});
router.patch('/change', authenticateToken, async (req, res) => {
    try {
        const courseOriginId = req.query.course_origin_id;
        const courseDestinationId = req.query.course_destination_id;
        const origin = await courseFor(req.user, courseOriginId);
        const destination = await courseFor(req.user, courseDestinationId);
        if (origin.team_id !== destination.team_id || origin.id === destination.id) throw error(400, 'Cursos no válidos');
        const entity = await Repository.query('students', [['course_id', '==', courseOriginId]]);
        for (const student of entity) {
            student.course_id = courseDestinationId;
            student.team_id = destination.team_id;
            student.coordinator_id = destination.coordinator_id;
            student.adviser_id = destination.adviser_id;
            student.course_name = destination.name;
            await Repository.update(student.id, student, 'students');
        }
        await Repository.update(courseOriginId, { state: 'inactive' }, 'courses');
        res.status(200).json({
            message: 'Estudiantes transferidos correctamente'
        });
    } catch (error) {
        return sendError(res, error, 'Fallo la migracion');
    }
});

module.exports = router;
