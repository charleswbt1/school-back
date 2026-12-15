const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Repository = require('../repositories/repository.js');

router.get('/dashboard', authenticateToken, async (req, res) => {
    try {
        const { id: userId, role, team_id: teamId } = req.user;
        const { year, month } = req.query;

        if (!['admin', 'director', 'coordinator'].includes(role)) {
            return res.status(403).json({ message: 'No tienes permisos' });
        }

        if (typeof year !== 'string' || typeof month !== 'string') {
            return res.status(400).json({ message: 'Año o mes seleccionado no válido' });
        }

        const selectedYear = Number(year);
        const selectedMonth = normalizeMonth(month);
        const selectedPeriod = getPeriod(year, month);

        if (selectedPeriod === null) {
            return res.status(400).json({ message: 'Año o mes seleccionado no válido' });
        }
        const isHistoricalPeriod = selectedPeriod < getCurrentPeriod();

        // FILTROS POR ROL
        const teamFilters = [];
        const coordinatorFilters = [['role', '==', 'coordinator']];
        if (role !== 'admin') {
            teamFilters.push(['id', '==', teamId]);
            coordinatorFilters.push(['team_id', '==', teamId]);
        }
        if (role === 'coordinator') {
            coordinatorFilters.push(['id', '==', userId]);
        }

        // EQUIPOS Y COORDINADORES
        const [teams, users] = await Promise.all([
            Repository.query('teams', teamFilters),
            Repository.query('users', coordinatorFilters)
        ]);
        const teamIds = new Set(teams.map(team => team.id));
        const coordinators = users.filter(user => teamIds.has(user.team_id));
        const coordinatorIds = coordinators.map(coordinator => coordinator.id);

        // CURSOS
        const allCourses = coordinatorIds.length
            ? await Repository.queryInChunks('courses', 'coordinator_id', coordinatorIds)
            : [];

        // EXCLUIR CURSOS FUTUROS
        const courses = allCourses.filter(course => {
            const coursePeriod = getPeriod(course.year, course.month);
            return coursePeriod === null || coursePeriod <= selectedPeriod;
        });
        const courseIds = courses.map(course => course.id);

        // CONSULTAR ESTUDIANTES
        const students = courseIds.length
            ? await Repository.queryInChunks('students', 'course_id', courseIds)
            : [];

        // AGRUPAR INFORMACIÓN
        const coordinatorsMap = groupBy(coordinators, 'team_id');
        const coursesMap = groupBy(courses, 'coordinator_id');
        const studentsMap = groupBy(students, 'course_id');

        // DASHBOARD
        const dashboard = teams.map(team => {
            const teamCoordinators = coordinatorsMap.get(team.id) || [];
            return {
                team_id: team.id,
                team_name: team.name,
                team_logo: team.logo || null,
                team_state: team.state,
                coordinators: teamCoordinators.map(coordinator => {
                    const coordinatorCourses = coursesMap.get(coordinator.id) || [];
                    return {
                        coordinator_id: coordinator.id,
                        coordinator_name: fullName(coordinator),
                        coordinator_state: coordinator.state,
                        courses: coordinatorCourses.map(course => {
                            const courseStudents = (
                                studentsMap.get(course.id) || []
                            ).filter(student =>
                                student.coordinator_id === coordinator.id
                            );
                            const metrics = calculateMetrics(
                                courseStudents,
                                selectedYear,
                                selectedMonth,
                                isHistoricalPeriod
                            );
                            return {
                                course_id: course.id,
                                course_name: course.name,
                                status: course.state,
                                year: course.year,
                                month: course.month,
                                ...metrics
                            };
                        })
                    };
                })
            };
        });

        return res.status(200).json(dashboard);
    } catch (error) {
        console.error('metrics dashboard:', error);
        return res.status(500).json({ message: 'Fallo al consultar las métricas' });
    }
});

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

function normalizeMonth(value) {
    const text = String(value ?? '').trim().toUpperCase();
    const index = months.indexOf(text);

    if (index !== -1) {
        return index + 1;
    }

    const month = Number(text);
    return Number.isInteger(month) &&
        month >= 1 &&
        month <= 12
        ? month
        : null;
}

function getPeriod(year, month) {
    const normalizedYear = Number(year);
    const normalizedMonth = normalizeMonth(month);

    if (
        !Number.isInteger(normalizedYear) ||
        normalizedYear < 2000 ||
        normalizedMonth === null
    ) {
        return null;
    }

    return normalizedYear * 12 + normalizedMonth;
}

function getCurrentPeriod() {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Mexico_City',
        year: 'numeric',
        month: 'numeric'
    }).formatToParts(new Date());

    const year = Number(parts.find(p => p.type === 'year').value);
    const month = Number(parts.find(p => p.type === 'month').value);
    return getPeriod(year, month);
}

function toCents(value) {
    const amount = Number(value);
    return Number.isFinite(amount)
        ? Math.round(amount * 100)
        : 0;
}

function toMoney(value) {
    return value / 100;
}

function percentage(value, total) {
    return total > 0
        ? Number((value / total * 100).toFixed(2))
        : 0;
}

function groupBy(items, field) {
    const map = new Map();

    for (const item of items) {
        const key = item[field];
        if (!map.has(key)) {
            map.set(key, []);
        }
        map.get(key).push(item);
    }
    return map;
}

function fullName(user) {
    return [
        user.first_name,
        user.last_name,
        user.second_last_name
    ].filter(Boolean).join(' ').trim();
}

function calculateMetrics(
    students,
    selectedYear,
    selectedMonth,
    isHistoricalPeriod
) {
    // COMUNIDAD ESCOLAR
    const community = {
        students: students.length,
        studentsActives: 0,
        studentsInactives: 0,
        studentPendings: 0,
        studentEndings: 0,
        studentsUnknown: 0
    };

    // FINANZAS
    let amount = 0;
    let titleAmount = 0;
    let titlePeriodAmount = 0;
    let totalAmount = 0;

    let paymentStudents = 0;
    let titlePaymentStudents = 0;
    let titlePeriodPaymentStudents = 0;
    let totalPaymentStudents = 0;
    let paymentCount = 0;
    let extensionStudents = 0;
    let extensionAmount = 0;

    // Distribución de pagos
    const paymentTypes = new Map();
    const paymentSources = new Map();

    // RECORRER ESTUDIANTES
    for (const student of students) {
        let studentQuota = 0;
        let studentTitle = 0;
        let studentTitlePeriod = 0;
        let studentTotal = 0;
        let hasExtension = false;

        const payments = Array.isArray(student.payments)
            ? student.payments
            : [];

        // PROCESAR PAGOS
        for (const payment of payments) {
            if (!payment) continue;
            const paymentAmount = toCents(payment.amount);
            const type = String(payment.type ?? '').trim().toLowerCase() || 'otro';
            const source = String(payment.source ?? '').trim().toLowerCase() || 'sin_especificar';
            const isSelectedPeriod =
                Number(payment.year) === selectedYear &&
                normalizeMonth(payment.month) === selectedMonth;

            // Titulaciones
            if (type === 'titulo') {
                studentTitle += paymentAmount;
            }
            // Excluir pagos de otros periodos
            if (!isSelectedPeriod) continue;
            // Total de ingresos del periodo
            studentTotal += paymentAmount;
            paymentCount++;
            // Identificar alumnos con prórroga
            if (payment.extension === true) {
                hasExtension = true;
                extensionAmount += paymentAmount;
            }
            // Distribución
            paymentTypes.set(type, (paymentTypes.get(type) || 0) + paymentAmount);
            paymentSources.set(source, (paymentSources.get(source) || 0) + paymentAmount);
            // Colegiaturas
            if (type === 'cuota') {
                studentQuota += paymentAmount;
            }
            // Titulaciones
            if (type === 'titulo') {
                studentTitlePeriod += paymentAmount;
            }
        }

        // ACUMULAR IMPORTES
        amount += studentQuota;
        titleAmount += studentTitle;
        titlePeriodAmount += studentTitlePeriod;
        totalAmount += studentTotal;

        // CONTABILIZAR ESTUDIANTES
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
        // Contabilizar prórroga
        if (hasExtension) {
            extensionStudents++;
        }

        // COMUNIDAD ESCOLAR
        const status = String(student.state ?? '').trim().toLowerCase();
        switch (status) {
            case 'active':
                community.studentsActives++;
                break;
            case 'inactive':
                if (isHistoricalPeriod && studentQuota > 0) {
                    community.studentsActives++;
                } else {
                    community.studentsInactives++;
                }
                break;
            case 'pending':
                community.studentPendings++;
                break;
            case 'ended':
                community.studentEndings++;
                break;
            default:
                community.studentsUnknown++;
                break;
        }
    }

    // RESPUESTA
    return {
        community,
        finances: {
            students: students.length,
            // Colegiaturas del periodo
            amount: toMoney(amount),
            paymentStudents,
            // Titulaciones históricas
            titleAmount: toMoney(titleAmount),
            titlePaymentStudents,
            // Titulaciones del periodo
            titlePeriodAmount: toMoney(titlePeriodAmount),
            titlePeriodPaymentStudents,
            // Ingresos generales del periodo
            totalAmount: toMoney(totalAmount),
            totalPaymentStudents,
            paymentCount,
            // Ingresos en tiempo
            onTimeAmount: toMoney(totalAmount - extensionAmount),
            // Prórrogas
            extensionAmount: toMoney(extensionAmount),
            extensionStudents,
            // Promedio por movimiento
            averagePayment: paymentCount > 0
                ? toMoney(Math.round(totalAmount / paymentCount))
                : 0,
            // Participación financiera
            participationRate: percentage(
                totalPaymentStudents,
                students.length
            ),
            // Distribución por concepto
            paymentTypes: Array.from(
                paymentTypes,
                ([type, amount]) => ({
                    type,
                    amount: toMoney(amount)
                })
            ),
            // Distribución por origen
            paymentSources: Array.from(
                paymentSources,
                ([source, amount]) => ({
                    source,
                    amount: toMoney(amount)
                })
            )
        }
    };
}

module.exports = router;