const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Utils = require('../config/utils.js');
const Repository = require('../repositories/repository.js');
const AttendanceDto = require('../dto/attendance-dto.js');

const repositoryName = 'attendances';

router.post('', authenticateToken, async (req, res) => {
    try {
        const { course_id, date, attendances } = req.body;
        const results = await Promise.allSettled(
            attendances.map(async attendance => {
                const data = {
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
        console.error('attendances post:', error);
        return res.status(412).json({
            success: false,
            message: 'Fallo al registrar asistencias'
        });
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
            const entity = await Repository.getById(id, repositoryName);
            entities = entity ? [entity] : [];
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
            entities = await Repository.query(repositoryName, filters);
        }
        res.status(200).json(entities.map(Utils.formatDates));
    } catch (error) {
        console.error('attendances get', error);
        res.status(412).json({ message: 'Fallo al consultar asistencia' });
    }
});

module.exports = router;