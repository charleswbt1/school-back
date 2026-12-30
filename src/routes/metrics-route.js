const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Repository = require('../repositories/repository.js');
const { findCourses, findUsersByRoles, isAdmin, validId } = require('../security/access');

router.get('/dashboard', authenticateToken, async (req, res) => {
    try {
        const { year, month } = req.query;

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

        const actor = req.user;
        const admin = isAdmin(actor);
        const fullTeamScope = admin || actor.scope === 'team';
        const courseFields = ['name', 'team_id', 'coordinator_id', 'year', 'month', 'state'];
        const coordinatorFields = ['first_name', 'last_name', 'second_last_name', 'team_id', 'role', 'state'];
        const teamFields = ['name', 'logo', 'state'];
        const studentFields = ['course_id', 'coordinator_id', 'team_id', 'user_id', 'state', 'payments'];

        // El catálogo de roles y el alcance determinan la población de coordinadores.
        // Se consulta en paralelo con los cursos y se proyectan solamente campos útiles.
        const coursesPromise = findCourses(actor, [], courseFields);
        const rosterPromise = fullTeamScope
            ? Repository.query('roles', [['scope', '==', 'coordinator']], null, null, ['scope'])
                .then(roles => findUsersByRoles(actor, ['coordinator', ...roles.map(r => r.id)], [], coordinatorFields))
            : actor.scope === 'coordinator'
                ? Repository.queryInChunks('users', 'id', [actor.id], [], coordinatorFields)
                : Promise.resolve([]);
        const [allCourses, roster] = await Promise.all([coursesPromise, rosterPromise]);
        const courses = allCourses.filter(course => {
            const coursePeriod = getPeriod(course.year, course.month);
            return (admin || actor.team_ids.includes(course.team_id)) &&
                (coursePeriod === null || coursePeriod <= selectedPeriod);
        });
        const allowedTeams = new Set(actor.team_ids || []);
        const teamIds = actor.scope === 'team' ? [...allowedTeams] :
            [...new Set([
                ...allCourses.map(c => c.team_id),
                ...(actor.scope === 'coordinator' ? [actor.team_id] : [])
            ].filter(id => validId(id) && allowedTeams.has(id)))];
        const coordinatorMap = new Map(roster.map(c => [c.id, c]));
        const missingIds = [...new Set(courses.map(c => c.coordinator_id).filter(validId))]
            .filter(id => !coordinatorMap.has(id));
        const courseIds = courses.map(c => c.id);
        const studentFilters = actor.scope === 'self' ? [['user_id', '==', actor.id]] : [];
        const [teams, additionalCoordinators, students] = await Promise.all([
            admin ? Repository.query('teams', [], null, null, teamFields) : Repository.queryInChunks('teams', 'id', teamIds, [], teamFields),
            Repository.queryInChunks('users', 'id', missingIds, [], coordinatorFields),
            Repository.queryInChunks('students', 'course_id', courseIds, studentFilters, studentFields)
        ]);
        for (const coordinator of additionalCoordinators) coordinatorMap.set(coordinator.id, coordinator);
        const rosterByTeam = groupBy(roster, 'team_id');
        const coursesByTeam = groupBy(courses, 'team_id');
        const studentsByCourse = groupBy(students, 'course_id');
        const dashboard = teams.filter(team => admin || teamIds.includes(team.id)).map(team => {
            const coordinatorsByCourse = groupBy(coursesByTeam.get(team.id) || [], 'coordinator_id');
            // Incluir también a los coordinadores sin cursos del periodo (o sin cursos en absoluto).
            // Una referencia desde un curso de otro equipo se conserva en ese equipo del curso.
            for (const coordinator of rosterByTeam.get(team.id) || []) {
                if (!coordinatorsByCourse.has(coordinator.id)) coordinatorsByCourse.set(coordinator.id, []);
            }
            const coordinators = [...coordinatorsByCourse].map(([coordinatorId, coordinatorCourses]) => {
                const coordinator = coordinatorMap.get(coordinatorId);
                return {
                    coordinator_id: coordinatorId ?? null,
                    coordinator_name: coordinator ? fullName(coordinator) || 'Sin nombre' : 'Sin coordinador',
                    coordinator_state: coordinator?.state ?? null,
                    courses: coordinatorCourses.map(course => {
                        const courseStudents = (studentsByCourse.get(course.id) || []).filter(student =>
                            student.team_id === course.team_id &&
                            student.coordinator_id === course.coordinator_id &&
                            (actor.scope !== 'self' || student.user_id === actor.id)
                        );
                        return {
                            course_id: course.id,
                            course_name: course.name,
                            status: course.state,
                            year: course.year,
                            month: course.month,
                            ...calculateMetrics(courseStudents, selectedYear, selectedMonth, isHistoricalPeriod)
                        };
                    })
                };
            }).sort((a, b) => a.coordinator_name.localeCompare(b.coordinator_name, 'es', { sensitivity: 'base' }));
            return {
                team_id: team.id,
                team_name: team.name,
                team_logo: team.logo || null,
                team_state: team.state,
                coordinators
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