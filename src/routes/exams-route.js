const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Utils = require('../config/utils.js');
const Repository = require('../repositories/repository.js');
const ExamDto = require('../dto/exam-dto.js');

const repositoryName = 'exams';
const { record, ensureTeam, findCourses, studentFor, isAdmin, error: accessError, sendError } = require('../security/access');
const { examFor, byTeam } = require('../security/resource-scope');

router.post('', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const scope = req.user.scope;
        const request = new ExamDto(req.body);
        request.team_id = req.body.team_id || req.user.team_id;
        ensureTeam(req.user, request.team_id);
        if (scope === 'teacher') {
            request.teacher_id = userId;
        }
        if (scope === 'coordinator') {
            request.coordinator_id = userId;
        }
        for (const id of [request.coordinator_id, request.teacher_id].filter(Boolean)) { const owner = await record('users', id); if (owner.team_id !== request.team_id) throw accessError(403, 'Responsable fuera del equipo'); }
        const entity = await Repository.create(
            request, repositoryName, { user: req.user }
        );
        res.status(201).json(Utils.formatDates(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo el registro del examen');
    }
});
router.get('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const state = req.query.state;
        const userId = req.user.id;
        const scope = req.user.scope;
        var entities;
        if (id) {
            const entity = await examFor(req.user, id, true);
            entities = [entity];
        } else {
            const filters = [];
            if (state) {
                filters.push(['state', '==', state]);
            }
            if (scope === 'teacher') {
                filters.push(['teacher_id', '==', userId]);
            }
            if (scope === 'coordinator') {
                filters.push(['coordinator_id', '==', userId]);
            }
            entities = await byTeam(req.user, repositoryName, filters);
            if (scope === 'self') entities = [];
        }
        res.status(200).json(entities.map(Utils.formatDates));
    } catch (error) {
        return sendError(res, error, 'Fallo al consultar examen');
    }
});
router.patch('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const existing = await examFor(req.user, id, true);
        const body = new ExamDto({ ...existing, ...req.body, team_id: existing.team_id, coordinator_id: existing.coordinator_id, teacher_id: existing.teacher_id });
        const entity = await Repository.update(
            id, body, repositoryName, { user: req.user }
        );
        res.status(200).json(Utils.formatDates(entity));
    } catch (error) {
        return sendError(res, error, 'Fallo al actualizar examen');
    }
});
router.delete('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        await examFor(req.user, id, true);
        const result = await Repository.delete(
            id, repositoryName, { user: req.user }
        );
        res.status(200).json(result);
    } catch (error) {
        return sendError(res, error, 'Fallo al borrar examen');
    }
});

router.get('/questions', authenticateToken, async (req, res) => {
    try {
        const id = req.query.exam_id;
        const entity = await examFor(req.user, id);
        const questions = entity.questions.map((question) => {
            const answers = question.answers.map((answer) => {
                return {
                    answer: answer.answer
                };
            }
            );
            return {
                question: question.question,
                answers: answers,
            };
        });
        res.status(200).json({
            id: id,
            name: entity.name,
            questions: questions,
            theme: entity.theme
        });
    } catch (error) {
        return sendError(res, error, 'Fallo al obtener preguntas');
    }
});
router.post('/evaluate', authenticateToken, async (req, res) => {
    try {
        const request = req.body;
        const exam = await examFor(req.user, request.exam_id);
        if (!exam) {
            throw new Error('No se encontró el examen');
        }

        if (request.answers.length !== exam.questions.length) {
            return res.status(400).json({
                message: "Número de respuestas incorrecto"
            });
        }

        let score = 0;
        exam.questions.forEach((question, i) => {
            const correctIndex = question.answers.findIndex(a => a.is_correct);
            if (request.answers[i].selected === correctIndex) {
                score++;
            }
        });

        const average = Number(((score / exam.questions.length) * 10).toFixed(1));
        const approved = average >= 7;
        const student = await studentFor(req.user, request.student_id);
        if (student.user_id !== req.user.id && !isAdmin(req.user)) throw accessError(403, 'No puedes presentar el examen de otro alumno');
        const classes = await Repository.query('classes', [['course_id', '==', student.course_id]]);
        if (!classes.some(c => (c.jobs || []).some(j => j.id === request.job_id && j.link === request.exam_id))) throw accessError(403, 'Examen no asignado al alumno');
        const jobs = Array.isArray(student.jobs) ? student.jobs : [];
        const existing = jobs.find(j => j.id === request.job_id);
        if (existing) existing.score = average; else jobs.push({ id: request.job_id, link: null, score: average });
        await Repository.update(student.id, { jobs }, 'students', { user: req.user, description: 'Evaluación de examen' });
        await Repository.saveAudit(
            { user: req.user }, 'exam', 'evaluate', request.exam_id
        );
        res.status(201).json({ score, average, approved });
    } catch (error) {
        return sendError(res, error, 'Fallo al evaluar examen');
    }
});

module.exports = router;
