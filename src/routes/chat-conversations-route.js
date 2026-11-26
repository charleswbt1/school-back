const express = require('express');
const router = express.Router();
const authenticateToken = require('../config/auth-middleware.js');
const Repository = require('../repositories/repository.js');
const ChatConversationDto = require('../dto/chat-conversation-dto.js');
const repositoryName = 'chat-conversations';

router.post('', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const role = req.user.role;
        const {
            name = '',
            type = 'direct',
            course_id,
            participant_ids = []
        } = req.body;
        const participantIds = [
            ...new Set([
                ...participant_ids,
                userId
            ])
        ];

        const conversations = await Repository.query(
            repositoryName,
            [
                ['participant_ids', 'array-contains', userId],
                ['type', '==', type],
                ['course.id', '==', course_id]
            ]
        );
        const existingConversation = conversations.find(conversation => {
            const ids = conversation.participant_ids || [];
            return ids.length === participantIds.length &&
                participantIds.every(id => ids.includes(id));
        });
        if (existingConversation) {
            return res.status(200).json(existingConversation);
        }
        if (type === 'direct') {
            if (participantIds.length !== 2) {
                return res.status(400).json({
                    message: 'Una conversación individual requiere dos participantes'
                });
            }
        } else if (type === 'group') {
            if (participantIds.length < 3 || participantIds.length > 30) {
                return res.status(400).json({
                    message: 'Una conversación grupal requiere entre 3 y 30 participantes'
                });
            }
            if (!name.trim()) {
                return res.status(400).json({
                    message: 'El nombre del grupo es obligatorio'
                });
            }
        } else {
            return res.status(400).json({
                message: 'El tipo de conversación es inválido'
            });
        }

        let course = null;
        if (role === 'coordinator') {
            const courses = await Repository.getById(course_id, 'courses');
            course = {
                id: course_id,
                name: courses?.name || 'IUC'
            }
        } else if (role === 'teacher') {
            const courses = await Repository.query('courses', [
                ['id', '==', course_id],
                ['teacher_id', '==', userId]
            ]);
            if (!courses.length) {
                return res.status(403).json({
                    message: 'No tienes acceso al curso seleccionado'
                });
            }
            course = courses[0];

            const studentUserIds = participantIds.filter(id => id !== userId);
            const students = await Repository.queryInChunks(
                'students',
                'user_id',
                studentUserIds,
                [
                    ['course_id', '==', course.id],
                    ['state', '==', 'active']
                ]
            );
            const validStudentIds = new Set(students.map(student => student.user_id));
            const invalidParticipants = studentUserIds.filter(id => !validStudentIds.has(id));
            if (invalidParticipants.length) {
                return res.status(403).json({
                    message: 'Uno o más participantes no pertenecen al curso'
                });
            }
        } else if (role === 'student') {
            const courses = await Repository.query('courses', [
                ['id', '==', course_id],
                ['state', '==', 'active']
            ]);
            if (!courses.length) {
                return res.status(403).json({
                    message: 'No tienes acceso al curso seleccionado'
                });
            }
            course = courses[0];
        }

        // participantes validos
        const users = await Repository.queryInChunks('users', 'id', participantIds);
        const usersMap = new Map(users.map(user => [user.id, user]));
        if (participantIds.some(id => !usersMap.has(id))) {
            return res.status(404).json({
                message: 'No se encontró uno o más participantes'
            });
        }
        const participants = participantIds.map(id => {
            const user = usersMap.get(id);
            return {
                id: user.id,
                name: [
                    user.first_name,
                    user.last_name,
                    user.second_last_name
                ].filter(Boolean).join(' ').trim(),
                role: user.role,
                image: user.image || null
            };
        });

        const unreadCount = Object.fromEntries(
            participantIds.map(id => [id, 0])
        );
        const request = new ChatConversationDto({
            name: type === 'group' ? name.trim() : '',
            type,
            course: {
                id: course.id,
                name: course.name
            },
            participant_ids: participantIds,
            participants,
            last_message: null,
            unread_count: unreadCount
        });
        const entity = await Repository.create(
            request,
            repositoryName,
            { user: req.user }
        );
        return res.status(201).json(Repository.formatDates(entity));
    } catch (error) {
        console.error('chat conversation post:', error);
        return res.status(500).json({ message: 'Fallo al registrar conversación' });
    }
});

router.get('', authenticateToken, async (req, res) => {
    try {
        const courseId = req.query.course_id;
        const type = req.query.type;

        const filters = [];
        filters.push(['participant_ids', 'array-contains', req.user.id]);

        if (courseId) {
            filters.push(['course_id', '==', courseId]);
        }
        if (type) {
            filters.push(['type', '==', type]);
        }

        const entities = await Repository.query(repositoryName, filters,
            { field: 'updatedAt', direction: 'desc' }
        );
        res.status(200).json(
            entities.map(entity => Repository.formatDates(entity))
        );
    } catch (error) {
        console.error('chat conversation get', error);
        res.status(412).json({ message: 'Fallo al consultar conversacion' });
    }
});

router.get('/contacts', authenticateToken, async (req, res) => {
    try {
        const role = req.user.role;
        const userId = req.user.id;
        const teamId = req.user.team_id;
        let contacts = [];

        if (role === 'coordinator') {
            const [team, students, courses] = await Promise.all([
                Repository.queryInChunks(
                    'users',
                    'role',
                    ['coordinator', 'adviser', 'teacher'],
                    [
                        ['state', '==', 'active'],
                        ['team_id', '==', teamId]
                    ]
                ),
                Repository.query('students', [
                    ['state', '==', 'active'],
                    ['coordinator_id', '==', userId]
                ]),
                Repository.query('courses', [
                    ['coordinator_id', '==', userId]
                ])
            ]);

            const teamContacts = team
                .filter(user => user.id !== userId)
                .map(user => contact(user, {
                    id: teamId,
                    name: 'IUC'
                }));
            const coursesMap = new Map(courses.map(course => [course.id, course]));
            const validStudents = students.filter(student =>
                student.user_id &&
                student.user_id !== userId &&
                coursesMap.has(student.course_id)
            );

            const users = await Repository.queryInChunks(
                'users',
                'id',
                validStudents.map(student => student.user_id),
                [
                    ['state', '==', 'active']
                ]
            );
            const usersMap = new Map(
                users.map(user => [user.id, user])
            );
            const studentContacts = validStudents.map(student => {
                const user = usersMap.get(student.user_id);
                const course = coursesMap.get(student.course_id);
                if (!user || !course) return null;
                return contact(user, course);
            });

            contacts = [
                ...teamContacts,
                ...studentContacts
            ];
        } else if (role === 'teacher') {
            const courses = await Repository.query('courses', [['teacher_id', '==', userId]]);
            const students = await Repository.queryInChunks(
                'students',
                'course_id', courses.map(course => course.id),
                [['state', '==', 'active']]
            );
            const users = await Repository.queryInChunks(
                'users',
                'id', students.map(student => student.user_id)
            );
            const usersMap = new Map(users.map(user => [user.id, user]));
            const coursesMap = new Map(courses.map(course => [course.id, course]));
            contacts = students.map(student => {
                const user = usersMap.get(student.user_id);
                const course = coursesMap.get(student.course_id);
                return contact(user, course);
            });
        } else if (role === 'student') {
            const student = await Repository.query('students', [['user_id', '==', userId]]);
            const course = await Repository.getById(student[0].course_id, 'courses');
            const teacher = await Repository.query('users', [['id', '==', course.teacher_id]]);
            const coordinator = await Repository.query('users', [['id', '==', course.coordinator_id]]);
            const students = await Repository.query('students', [['course_id', '==', course.id], ['state', '==', 'active']]);
            const studentUserIds = students.map(student => student.user_id);
            const users = await Repository.queryInChunks('users', 'id', studentUserIds);
            contacts = [
                contact(teacher[0], course),
                contact(coordinator[0], course),
                ...users.filter(user => user.id !== userId).map(user => contact(user, course))
            ];
        }
        const groupOrder = {
            IUC: 1
        }
        const roleOrder = {
            coordinator: 1,
            adviser: 2,
            teacher: 3,
            student: 4
        };
        const result = contacts.filter(Boolean).sort((a, b) =>
            (a.course.date_init || '').localeCompare(b.course.date_init || '', 'es') ||
            (groupOrder[a.course?.name] ?? 99) - (groupOrder[b.course?.name] ?? 99) ||
            (a.course?.name || '').localeCompare(b.course?.name || '', 'es') ||
            (roleOrder[a.role] ?? 99) - (roleOrder[b.role] ?? 99) ||
            (a.name || '').localeCompare(b.name || '', 'es')
        );
        res.status(200).json(result);
    } catch (error) {
        console.error('chat conversation get', error);
        res.status(412).json({ message: 'Fallo al consultar conversacion' });
    }
});

function contact(user, course) {
    return {
        id: user.id,
        name: [
            user.first_name,
            user.last_name,
            user.second_last_name
        ].filter(Boolean).join(' ').trim(),
        role: user.role,
        course: {
            id: course.id,
            name: course.name,
            date_init: course.date_init
        }
    };
}

module.exports = router;