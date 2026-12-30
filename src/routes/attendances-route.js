const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Utils = require('../config/utils.js');
const Repository = require('../repositories/repository.js');
const AttendanceDto = require('../dto/attendance-dto.js');

const repositoryName = 'attendances';
const { courseFor, findCourses, record, error: accessError, sendError } = require('../security/access');

router.post('', authenticateToken, async (req, res) => {
    try {
        const { course_id, date, attendances } = req.body;
        const course = await courseFor(req.user, course_id);
        if (!Array.isArray(attendances) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw accessError(400, 'Asistencia no válida');
        const students = await Repository.query('students', [['course_id', '==', course_id], ['state', '==', 'active']]);
        const validIds = new Set(students.map(s => s.user_id));
        const results = await Promise.allSettled(
            attendances.map(async attendance => {
                if (!validIds.has(attendance.user_id)) throw accessError(403, 'Alumno fuera del curso');
                const data = {
                    team_id: course.team_id,
                    ...attendance,
                    course_id,
                    date
                };
                const entity = await Repository.query(repositoryName, [
                    ['course_id', '==', course_id],
                    ['date', '==', date],
                    ['user_id', '==', data.user_id]
                ]);
                if (entity.length) {
                    await Repository.update(
                        entity[0].id,
                        new AttendanceDto({
                            ...data,
                            id: entity[0].id
                        }),
                        repositoryName,
                        { user: req.user }
                    );
                    return {
                        user_id: data.user_id,
                        status: data.status,
                        operation: 'updated'
                    };
                } else {
                    await Repository.create(
                        new AttendanceDto(data),
                        repositoryName,
                        { user: req.user }
                    );
                    return {
                        user_id: data.user_id,
                        status: data.status,
                        operation: 'created'
                    };
                }
            })
        );

        const successful = [];
        const failed = [];
        results.forEach((result, index) => {
            if (result.status === 'fulfilled') {
                successful.push(result.value);
            } else {
                const attendance = attendances[index];
                failed.push({
                    user_id: attendance?.user_id ?? null,
                    status: attendance?.status ?? null,
                    message: 'No se pudo registrar la asistencia'
                });
            }
        });
        const response = {
            message: failed.length
                ? 'No se pudieron registrar todas las asistencias'
                : 'Asistencias registradas correctamente',
            total: attendances.length,
            saved: successful.length,
            errors: failed.length,
            successful,
            failed
        };
        return res.status(200).json(response);
    } catch (error) {
        return sendError(res, error, 'Fallo al registrar asistencias');
    }
});
router.get('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const courseId = req.query.course_id;
        const date = req.query.date;
        const userId = req.query.user_id;
        var entities;
        if (id) {
            const entity = await record(repositoryName, id);
            await courseFor(req.user, entity.course_id);
            if (req.user.scope === 'self' && entity.user_id !== req.user.id) throw accessError(403, 'Asistencia fuera de alcance');
            entities = [entity];
        } else {
            const filters = [];
            if (courseId) {
                filters.push(['course_id', '==', courseId]);
            }
            if (userId) {
                filters.push(['user_id', '==', userId]);
            }
            if (date) {
                filters.push(['date', '==', date]);
            }
            const courses = courseId ? [await courseFor(req.user, courseId)] : await findCourses(req.user);
            if (req.user.scope === 'self') filters.push(['user_id', '==', req.user.id]);
            entities = await Repository.queryInChunks(repositoryName, 'course_id', courses.map(c => c.id), filters.filter(([field]) => field !== 'course_id'));
        }
        res.status(200).json(entities.map(Utils.formatDates));
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar asistencia');
    }
});

module.exports = router;