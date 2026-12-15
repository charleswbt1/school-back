const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Utils = require('../config/utils.js');
const { getBucket } = require('../config/firebase');
const Repository = require('../repositories/repository.js');
const StudentDto = require('../dto/student-dto.js');

const repositoryName = 'students';

router.post('', authenticateToken, async (req, res) => {
    const { user_id, course_id, adviser_id } = req.body;
    try {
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
        const course = await Repository.getById(course_id, 'courses');
        const content = await Repository.getById(course.content_id, 'contents');
        const studentDto = new StudentDto({
            school_id: '',
            user_id: user_id,
            course_id: course_id,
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
        newStudent.state = 'pending';
        await Repository.update(newStudent.id, newStudent, repositoryName);
        const user = await Repository.getById(user_id, 'users');
        if (!user.team_id) {
            // TODO eliminar cuando todos tengan team_id
            const coordinator = await Repository.getById(course.coordinator_id, 'users');
            user.team_id = coordinator.team_id;
            await Repository.update(user_id, user, 'users');
        }
        res.status(201).json({
            id: newStudent.id,
            user_id: newStudent.user_id
        });
    } catch (error) {
        console.error('students post', error);
        res.status(500).json({ message: 'Fallo al registrar alumno' });
    }
});
router.get('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const state = req.query.state;
        const courseId = req.query.course_id;
        var entities;
        if (id) {
            const entity = await Repository.getById(id, repositoryName);
            entities = entity ? [entity] : [];
        } else {
            const filters = [];
            if (state) {
                filters.push(['state', '==', state]);
            }
            if (courseId) {
                filters.push(['course_id', '==', courseId]);
                filters.push(['state', '==', 'active']);
            }
            entities = await Repository.query(repositoryName, filters);
        }
        res.status(200).json(entities.map(entity => Repository.formatDates(entity)));
    } catch (error) {
        console.error('students get', error);
        res.status(412).json({ message: 'Fallo al consultar alumno' });
    }
});
router.patch('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const entity = await Repository.update(
            id, req.body, repositoryName, { user: req.user }
        );
        res.status(200).json(Utils.formatDates(entity));
    } catch (error) {
        console.error('students patch', error);
        res.status(412).json({ message: 'Fallo al actualizar alumno' });
    }
});
router.delete('', authenticateToken, async (req, res) => {
    try {
        const id = req.query.id;
        const entity = await Repository.getById(id, repositoryName);
        if (!entity) {
            return res.status(404).json({ message: 'Estudiante no encontrado' });
        }
        entity.documents.forEach(async document => {
            if (document.url && !document.url.includes('stripe.jpg')) {
                await deleteFile(document.url);
            }
        });
        await Repository.delete(
            id, repositoryName, { user: req.user }
        );
        res.status(200).json({ message: 'Estudiante eliminado exitosamente' });
    } catch (error) {
        console.error('students delete', error);
        res.status(412).json({ message: 'Fallo al borrar alumno' });
    }
});

router.get('/courses', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const entities = await Repository.query(
            'students',
            [
                ['user_id', '==', userId]
            ]
        );
        res.status(200).json(entities.map(entity => ({
            course_id: entity.course_id,
            course_name: entity.course_name,
            id: entity.id,
            image: entity.image
        })));
    } catch (error) {
        console.error('students courses', error);
        res.status(412).json({ message: 'Fallo al consultar los cursos del alumno' });
    }
});
router.get('/data', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const role = req.user.role;
        const courseId = req.query.course_id;

        let modulesTotal = 0;
        let contentId = '';

        const filters = [];
        let entities = [];

        if (role === 'adviser') {
            const today = new Date().toISOString().split('T')[0];
            const coursesAvaliables = await Repository.query('courses', [
                ['state', '==', 'active'],
                ['date_init', '>=', today]
            ]);
            const courses = coursesAvaliables.filter(course => course.adviser_id === userId);
            for (const course of courses) {
                const students = await Repository.query(repositoryName, [
                    ['course_id', '==', course.id]
                ]);
                entities.push(
                    ...students.map(student => ({
                        ...student,
                        date_init: course.date_init
                    }))
                );
            }
        }
        if (role === 'coordinator') {
            filters.push(['coordinator_id', '==', userId]);
            entities = await Repository.query(repositoryName, filters);
        }
        if (courseId) {
            filters.push(['course_id', '==', courseId]);
            filters.push(['state', '==', 'active']);

            const course = await Repository.getById(courseId, 'courses');
            const content = await Repository.getById(course.content_id, 'contents');
            modulesTotal = content.modules.length;
            contentId = course.content_id;
            entities = await Repository.query(repositoryName, filters);
        }

        const response = await Promise.all(
            entities.map(async entity => {
                const user = await Repository.getById(entity.user_id, 'users');
                return {
                    id: entity.id,
                    user_id: entity.user_id,
                    curp: user?.curp,
                    name: user?.first_name + ' ' + user?.last_name + ' ' + user?.second_last_name,
                    course_name: entity.course_name,
                    course_id: entity.course_id,
                    phone: user?.phone,
                    state: entity.state,
                    modulesTotal: modulesTotal,
                    notes: entity.notes,
                    content_id: contentId,
                    total_paid: entity.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
                    adviser_id: entity.adviser_id,
                    date_init: entity.date_init,
                    payments: entity.payments
                };
            }
            ));
        res.status(200).json(response);
    } catch (error) {
        console.error('students data', error);
        res.status(412).json({ message: 'Fallo al consultar los datos del alumno' });
    }
});
router.post('/bill', authenticateToken, async (req, res) => {
    const { url, amount, student_id, year, month, type, source, is_refund, extension } = req.body;
    try {
        if (amount <= 0) {
            return res.status(400).json({ message: 'Monto no válido' });
        }
        const student = await Repository.getById(student_id, repositoryName);
        if (!student) {
            return res.status(409).json({ message: 'No se encontró al estudiante' });
        }
        const amountFinal = is_refund ? Number(amount) * -1 : Number(amount);

        student.payments.push({
            id: `PAY_${Date.now()}`,
            amount: amountFinal,
            type,
            source: source,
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
        console.error('students bill post', error);
        res.status(500).json({ message: 'Fallo al registrar pago' });
    }
});
router.delete('/bill', authenticateToken, async (req, res) => {
    try {
        const { student_id, payment_id } = req.body;
        const student = await Repository.getById(student_id, repositoryName);
        const payment = student.payments.find(payment => payment.id === payment_id);

        if (payment.url && !payment.url.includes('stripe.jpg')) {
            const bucket = getBucket();
            const filePath = decodeURIComponent(
                new URL(payment.url).pathname.replace(`/${bucket.name}/`, "")
            );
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
        console.error('students bill delete', error);
        res.status(500).json({ message: 'Fallo al eliminar pago' });
    }
});
router.post('/document', authenticateToken, async (req, res) => {
    const { url, type, student_id, job_id, job_score } = req.body;
    try {
        const student = await Repository.getById(student_id, repositoryName);
        if (!student) {
            return res.status(409).json({ message: 'No se encontró al estudiante' });
        }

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
                    score: job_score || 0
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
        console.error('students document post', JSON.stringify(req.body), error);
        res.status(500).json({ message: 'Fallo al registrar documento' });
    }
});
router.delete('/document', authenticateToken, async (req, res) => {
    try {
        const { student_id, type, job_id } = req.body;
        const student = await Repository.getById(student_id, repositoryName);
        const url = job_id
            ? student.jobs.find(job => job.id === job_id)?.link
            : student.documents.find(document => document.type === type)?.url;
        if (!url) {
            return res.status(201).json({ message: 'Documento no encontrado' });
        }

        const bucket = getBucket();
        const filePath = decodeURIComponent(
            new URL(url).pathname.replace(`/${bucket.name}/`, "")
        );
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
        console.error('students document delete', error);
        res.status(500).json({ message: 'Fallo al eliminar documento' });
    }
});
router.post('/qualification', authenticateToken, async (req, res) => {
    const { module_id, qualification, student_id, state } = req.body;
    try {
        if (qualification <= 0 || qualification > 10) {
            return res.status(400).json({ message: 'Calificación no válida' });
        }
        const student = await Repository.getById(student_id, repositoryName);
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
        console.error('students qualification', error);
        res.status(500).json({ message: 'Fallo en registrar calificación' });
    }
});
router.post('/job-qualification', authenticateToken, async (req, res) => {
    const { student_id, job_id, qualification } = req.body;
    try {
        if (qualification < 0 || qualification > 10) {
            return res.status(400).json({ message: 'Calificación no válida' });
        }
        const student = await Repository.getById(student_id, repositoryName);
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
        console.error('student job-qualification', JSON.stringify(req.body), error);
        res.status(500).json({ message: 'Fallo en registrar calificación de trabajo' });
    }
});
router.get('/control', authenticateToken, async (req, res) => {
    try {
        const courseId = req.query.course_id;
        const course = await Repository.getById(courseId, 'courses');
        var entities = await Repository.query(
            'students',
            [
                ['course_id', '==', courseId]
            ]
        );

        const students = await Promise.all(
            entities.map(async entity => {
                const user = await Repository.getById(entity.user_id, 'users');
                return {
                    id: entity.id,
                    user_id: user?.id,
                    curp: user?.curp,
                    name: user?.first_name + ' ' + user?.last_name + ' ' + user?.second_last_name,
                    first_name: user?.first_name,
                    last_name: user?.last_name,
                    second_last_name: user?.second_last_name,
                    phone: user?.phone,
                    nick_name: user?.nick_name,
                    state: entity?.state,
                    school_id: entity.school_id,
                    adviser_id: entity.adviser_id,
                    payments: entity.payments || [],
                    documents: entity.documents || []
                };
            }
            ));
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
        console.error('students control', error);
        res.status(412).json({ message: 'Fallo al consultar el control del alumno' });
    }
});

async function deleteFile(fileUrl) {
    try {
        const bucket = getBucket();
        const filePath = decodeURIComponent(
            new URL(fileUrl).pathname.replace(`/${bucket.name}/`, "")
        );
        await bucket.file(filePath).delete();
    } catch (error) {
        console.error('Error deleting file', fileUrl, error);
    }
}

module.exports = router;
