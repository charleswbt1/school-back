// Catálogo de operaciones. No contiene decisiones de alcance.
const groups = {
    profile: ['read', 'update', 'password'],
    users: ['read', 'create', 'update', 'reset_password', 'import', 'manage_access'],
    teams: ['read', 'create', 'update'],
    courses: ['read', 'create', 'update', 'delete', 'transfer'],
    students: ['read', 'create', 'update', 'delete', 'control', 'data', 'own_courses'],
    contents: ['read', 'create', 'update'],
    squads: ['read', 'create', 'update'],
    classes: ['read', 'create', 'update'],
    exams: ['read', 'create', 'update', 'delete', 'take'],
    attendance: ['read', 'manage'],
    qualifications: ['manage'],
    documents: ['create', 'delete', 'pdf'],
    payments: ['read', 'create', 'delete', 'checkout', 'account'],
    files: ['upload', 'delete'],
    chat: ['read', 'create', 'send', 'update', 'contacts'],
    metrics: ['read']
};
const permissions = Object.freeze(Object.entries(groups).flatMap(([group, actions]) => actions.map(action => group + '.' + action)));
const permissionSet = new Set(permissions);
const profile = ['profile.read', 'profile.update', 'profile.password'];
const academic = ['courses.read', 'students.read', 'students.data', 'contents.read', 'classes.read', 'classes.create', 'classes.update', 'exams.read', 'exams.create', 'exams.update', 'exams.delete', 'qualifications.manage', 'files.upload', 'files.delete'];
const chat = ['chat.read', 'chat.create', 'chat.send', 'chat.update', 'chat.contacts'];
const defaults = {
    admin: { name: 'Administrador', scope: 'global', permissions, manageable_roles: [] },
    director: { name: 'Director', scope: 'team', permissions: [...profile, 'metrics.read'], manageable_roles: [] },
    coordinator: { name: 'Coordinador', scope: 'coordinator', permissions: [...profile, ...academic, ...chat, 'metrics.read', 'users.read', 'users.create', 'users.update', 'users.reset_password', 'users.import', 'courses.create', 'courses.update', 'courses.delete', 'courses.transfer', 'students.create', 'students.update', 'students.delete', 'students.control', 'contents.create', 'contents.update', 'squads.read', 'squads.create', 'squads.update', 'payments.read', 'payments.create', 'payments.delete', 'documents.pdf'], manageable_roles: ['student', 'teacher', 'adviser'] },
    counter: { name: 'Contador', scope: 'team', permissions: [...profile, 'courses.read', 'students.control', 'contents.read', 'users.read', 'payments.read', 'teams.read'], manageable_roles: [] },
    adviser: { name: 'Asesor', scope: 'adviser', permissions: [...profile, 'courses.read', 'students.data', 'users.read', 'users.create', 'students.create', 'payments.read', 'payments.create', 'files.upload'], manageable_roles: ['student'] },
    teacher: { name: 'Docente', scope: 'teacher', permissions: [...profile, ...academic, ...chat, 'attendance.read', 'attendance.manage'], manageable_roles: [] },
    student: { name: 'Alumno', scope: 'self', permissions: [...profile, ...chat, 'students.own_courses', 'courses.read', 'classes.read', 'exams.take', 'documents.create', 'documents.delete', 'files.upload', 'payments.checkout'], manageable_roles: [] }
};
const roles = Object.freeze(Object.keys(defaults));
const scopes = ['team', 'coordinator', 'teacher', 'adviser', 'self'];
// Los privilegios de control de acceso son reservados al administrador.
const reserved = new Set(['users.manage_access']);
function hasPermission(actor, permission) {
    return !!actor && permissionSet.has(permission) &&
        (actor.role === 'admin' || (!reserved.has(permission) && Array.isArray(actor.permissions) && actor.permissions.includes(permission)));
}
module.exports = { permissions, permissionSet, defaults, roles, scopes, reserved, hasPermission };
