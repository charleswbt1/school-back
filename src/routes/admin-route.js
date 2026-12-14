const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Repository = require('../repositories/repository.js');

const repositoryCoursesName = 'courses';

router.get('/review', authenticateToken, async (req, res) => {
    try {
        const { year, month } = req.query;
        const coordinators = await Repository.query('users', [
            ['role', '==', 'coordinator'],
            ['team_id', '==', req.user.team_id]
        ]);
        const review = await Promise.all(
            coordinators.map(async coordinator => {
                const courses = await Repository.query(repositoryCoursesName, [
                    ['coordinator_id', '==', coordinator.id]
                ]);
                const students = await Repository.query('students', [
                    ['coordinator_id', '==', coordinator.id]
                ]);
                const courseReview = courses.map(course => {
                    let paymentStudents = 0;
                    let titlePaymentStudents = 0;
                    const courseStudents = students.filter(student => student.course_id === course.id);
                    const amount = courseStudents.reduce((sum, student) => {
                        const total = (student.payments || [])
                            .filter(payment =>
                                payment.year == year &&
                                payment.month == month &&
                                payment.type === 'cuota'
                            )
                            .reduce((s, payment) => s + (Number(payment.amount) || 0), 0);
                        if (total > 0) {
                            paymentStudents++;
                        }
                        return sum + total;
                    }, 0);

                    const titleAmount = courseStudents.reduce((sum, student) => {
                        const total = (student.payments || [])
                            .filter(payment => payment.type === 'titulo')
                            .reduce((s, payment) => s + (Number(payment.amount) || 0), 0);
                        if (total > 0) {
                            titlePaymentStudents++;
                        }
                        return sum + total;
                    }, 0);
                    return {
                        course_name: course.name,
                        students: courseStudents.length,
                        paymentStudents,
                        amount,
                        titlePaymentStudents,
                        titleAmount,
                        year: course.year,
                        month: course.month
                    };
                });
                return {
                    coordinator_name: `${coordinator.first_name} ${coordinator.last_name} ${coordinator.second_last_name}`,
                    courses: courseReview.filter(
                        course => course.amount > 0 || course.titleAmount > 0
                    )
                };
            })
        );
        res.status(200).json(review);
    } catch (error) {
        console.error('courses review', error);
        res.status(412).json({ message: 'Fallo al consultar la revision' });
    }
});

router.get('/community', authenticateToken, async (req, res) => {
    try {
        const teamId = req.user.team_id;
        const coordinators = await Repository.query('users', [
            ['role', '==', 'coordinator'],
            ['team_id', '==', teamId]
        ]);
        if (!coordinators.length) { return res.status(200).json([]); }

        const coordinatorIds = coordinators.map(coordinator => coordinator.id);
        const [courses, students] = await Promise.all([
            Repository.queryInChunks(
                repositoryCoursesName, 'coordinator_id', coordinatorIds
            ),
            Repository.queryInChunks(
                'students', 'coordinator_id', coordinatorIds
            )
        ]);

        const coursesMap = new Map();
        const studentsMap = new Map();
        for (const course of courses) {
            if (!coursesMap.has(course.coordinator_id)) {
                coursesMap.set(course.coordinator_id, []);
            }
            coursesMap.get(course.coordinator_id).push(course);
        }

        for (const student of students) {
            if (!studentsMap.has(student.course_id)) {
                studentsMap.set(student.course_id, {
                    active: 0,
                    inactive: 0,
                    pending: 0,
                    ended: 0
                });
            }
            const counters = studentsMap.get(student.course_id);
            switch (student.state) {
                case 'active': counters.active++; break;
                case 'inactive': counters.inactive++; break;
                case 'pending': counters.pending++; break;
                case 'ended': counters.ended++; break;
            }
        }

        const review = coordinators.map(coordinator => {
            const coordinatorCourses = coursesMap.get(coordinator.id) || [];
            const courseReview = coordinatorCourses.map(course => {
                const counters = studentsMap.get(course.id) || {
                    active: 0,
                    inactive: 0,
                    pending: 0,
                    ended: 0
                };
                return {
                    course_name: course.name,
                    status: course.state,
                    course_id: course.id,
                    students:
                        counters.active +
                        counters.inactive +
                        counters.pending +
                        counters.ended,
                    studentsActives: counters.active,
                    studentsInactives: counters.inactive,
                    studentPendings: counters.pending,
                    studentEndings: counters.ended,
                    year: course.year,
                    month: course.month
                };
            });

            return {
                coordinator_name: [
                    coordinator.first_name,
                    coordinator.last_name,
                    coordinator.second_last_name
                ].filter(Boolean).join(' ').trim(),
                courses: courseReview,
                totalStudents: courseReview.reduce((sum, course) => sum + course.students, 0),
                totalStudentsActives: courseReview.reduce((sum, course) => sum + course.studentsActives, 0)
            };
        });

        return res.status(200).json(review);
    } catch (error) {
        console.error('courses community:', error);
        return res.status(500).json({ message: 'Fallo al consultar la comunidad' });
    }
});

router.get('/finances', authenticateToken, async (req, res) => {
    try {
        const { year, month } = req.query;
        const teamId = req.user.team_id;

        const selectedYear = Number(year);
        const selectedMonth = Number(month);

        if (
            !Number.isInteger(selectedYear) ||
            selectedYear < 2000 ||
            !Number.isInteger(selectedMonth) ||
            selectedMonth < 1 ||
            selectedMonth > 12
        ) {
            return res.status(400).json({
                message: 'El año o mes seleccionado no es válido'
            });
        }

        if (!teamId) {
            return res.status(400).json({
                message: 'El usuario no tiene un equipo asignado'
            });
        }

        const months = [
            'ENERO',
            'FEBRERO',
            'MARZO',
            'ABRIL',
            'MAYO',
            'JUNIO',
            'JULIO',
            'AGOSTO',
            'SEPTIEMBRE',
            'OCTUBRE',
            'NOVIEMBRE',
            'DICIEMBRE'
        ];

        const selectedMonthName = months[selectedMonth - 1];

        const coordinators = await Repository.query('users', [
            ['role', '==', 'coordinator'],
            ['team_id', '==', teamId]
        ]);

        if (!coordinators.length) {
            return res.status(200).json([]);
        }

        const coordinatorIds = coordinators.map(coordinator => coordinator.id);

        const [courses, students] = await Promise.all([
            Repository.queryInChunks(
                repositoryCoursesName,
                'coordinator_id',
                coordinatorIds
            ),
            Repository.queryInChunks(
                'students',
                'coordinator_id',
                coordinatorIds
            )
        ]);

        const coursesMap = new Map();
        const studentsMap = new Map();

        for (const course of courses) {
            if (!coursesMap.has(course.coordinator_id)) {
                coursesMap.set(course.coordinator_id, []);
            }
            coursesMap.get(course.coordinator_id).push(course);
        }

        for (const student of students) {
            if (!studentsMap.has(student.course_id)) {
                studentsMap.set(student.course_id, []);
            }
            studentsMap.get(student.course_id).push(student);
        }

        const toCents = value => {
            const amount = Number(value);
            return Number.isFinite(amount)
                ? Math.round(amount * 100)
                : 0;
        };
        const toMoney = value => value / 100;

        const review = coordinators.map(coordinator => {
            const coordinatorCourses = coursesMap.get(coordinator.id) || [];
            const courseReview = coordinatorCourses.map(course => {
                const courseStudents = (studentsMap.get(course.id) || [])
                    .filter(student => student.coordinator_id === coordinator.id);

                let amount = 0;
                let titleAmount = 0;
                let titlePeriodAmount = 0;
                let totalAmount = 0;

                let paymentStudents = 0;
                let titlePaymentStudents = 0;
                let titlePeriodPaymentStudents = 0;
                let totalPaymentStudents = 0;
                let paymentCount = 0;

                const paymentTypes = new Map();
                const paymentSources = new Map();

                for (const student of courseStudents) {
                    let studentQuota = 0;
                    let studentTitle = 0;
                    let studentTitlePeriod = 0;
                    let studentTotal = 0;

                    const payments = Array.isArray(student.payments)
                        ? student.payments
                        : [];

                    for (const payment of payments) {
                        const paymentAmount = toCents(payment.amount);
                        const type = String(payment.type || 'otro')
                            .trim()
                            .toLowerCase();

                        const source = String(payment.source || 'sin_especificar')
                            .trim()
                            .toLowerCase();

                        const paymentMonth = String(payment.month ?? '')
                            .trim()
                            .toUpperCase();

                        const isSelectedPeriod =
                            Number(payment.year) === selectedYear &&
                            (
                                paymentMonth === selectedMonthName ||
                                Number(paymentMonth) === selectedMonth
                            );

                        if (type === 'titulo') { studentTitle += paymentAmount; }
                        if (!isSelectedPeriod) continue;

                        studentTotal += paymentAmount;
                        paymentCount++;

                        paymentTypes.set(
                            type,
                            (paymentTypes.get(type) || 0) +
                            paymentAmount
                        );

                        paymentSources.set(
                            source,
                            (paymentSources.get(source) || 0) +
                            paymentAmount
                        );

                        if (type === 'cuota') {
                            studentQuota += paymentAmount;
                        }

                        if (type === 'titulo') {
                            studentTitlePeriod += paymentAmount;
                        }
                    }

                    amount += studentQuota;
                    titleAmount += studentTitle;
                    titlePeriodAmount += studentTitlePeriod;
                    totalAmount += studentTotal;

                    if (studentQuota > 0) {
                        paymentStudents++;
                    }

                    if (studentTitle > 0) {
                        titlePaymentStudents++;
                    }

                    if (studentTitlePeriod > 0) {
                        titlePeriodPaymentStudents++;
                    }

                    if (studentTotal > 0) {
                        totalPaymentStudents++;
                    }
                }

                return {
                    course_id: course.id,
                    course_name: course.name,
                    status: course.state,
                    students: courseStudents.length,
                    paymentStudents,
                    amount: toMoney(amount),
                    titlePaymentStudents,
                    titleAmount: toMoney(titleAmount),
                    titlePeriodPaymentStudents,
                    titlePeriodAmount: toMoney(titlePeriodAmount),
                    totalPaymentStudents,
                    totalAmount: toMoney(totalAmount),
                    paymentCount,
                    averagePayment: paymentCount > 0
                        ? toMoney(Math.round(totalAmount / paymentCount))
                        : 0,
                    participationRate: courseStudents.length > 0
                        ? Number((
                            totalPaymentStudents /
                            courseStudents.length * 100
                        ).toFixed(2))
                        : 0,
                    paymentTypes: Array.from(
                        paymentTypes,
                        ([type, amount]) => ({
                            type,
                            amount: toMoney(amount)
                        })
                    ),
                    paymentSources: Array.from(
                        paymentSources,
                        ([source, amount]) => ({
                            source,
                            amount: toMoney(amount)
                        })
                    ),
                    year: course.year,
                    month: course.month
                };
            });

            return {
                coordinator_id: coordinator.id,
                coordinator_name: [
                    coordinator.first_name,
                    coordinator.last_name,
                    coordinator.second_last_name
                ].filter(Boolean).join(' ').trim(),
                courses: courseReview
            };
        });
        return res.status(200).json(review);
    } catch (error) {
        console.error('courses finances:', error);
        return res.status(500).json({ message: 'Fallo al consultar las métricas financieras' });
    }
});

module.exports = router;