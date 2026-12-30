// Todas las rutas autenticadas se resuelven por método y ruta, no por rol.
const policies = {
    'POST users': 'users.create',
    'GET users': req => req.query.all === 'true' || Object.hasOwn(req.query, 'scope') || req.query.role || req.query.state || req.query.id && req.query.id !== req.user.id ? 'users.read' : 'profile.read',
    'GET users/directory': 'users.read',
    'PATCH users': req => req.query.id === req.user.id ? 'profile.update' : 'users.update',
    'POST users/password': 'profile.password',
    'POST users/reset-password': 'users.reset_password',
    'POST users/import/students': 'users.import',
    'PATCH users/access': 'users.manage_access',
    'GET roles': 'admin',
    'POST roles': 'admin',
    'PATCH roles': 'admin',
    'GET roles/catalog': 'admin',
    'GET roles/assignable': 'users.create',
    'GET auth/session': null, 'POST auth/logout-all': null, 'POST auth/password': 'profile.password',
    'GET teams': 'teams.read', 'POST teams': 'teams.create', 'PATCH teams': 'teams.update',
    'GET courses': 'courses.read', 'POST courses': 'courses.create', 'PATCH courses': 'courses.update', 'DELETE courses': 'courses.delete',
    'GET courses/student': 'students.own_courses', 'PATCH courses/change': 'courses.transfer',
    'GET students': 'students.read', 'POST students': 'students.create', 'PATCH students': 'students.update', 'DELETE students': 'students.delete',
    'GET students/community': req => req.user.permissions.includes('students.data') ? 'students.data' : 'students.control',
    'GET students/community/options': req => req.user.permissions.includes('students.data') ? 'students.data' : 'students.control',
    'GET students/courses': 'students.own_courses', 'GET students/data': 'students.data', 'GET students/control': 'students.control',
    'POST students/bill': 'payments.create', 'DELETE students/bill': 'payments.delete',
    'POST students/document': 'documents.create', 'DELETE students/document': 'documents.delete',
    'POST students/qualification': 'qualifications.manage',
    'POST students/job-qualification': 'qualifications.manage',
    'GET contents': 'contents.read', 'POST contents': 'contents.create', 'PATCH contents': 'contents.update',
    'GET squads': 'squads.read', 'POST squads': 'squads.create', 'PATCH squads': 'squads.update',
    'GET classes': 'classes.read', 'POST classes': 'classes.create', 'PATCH classes': 'classes.update',
    'GET exams': 'exams.read', 'POST exams': 'exams.create', 'PATCH exams': 'exams.update', 'DELETE exams': 'exams.delete',
    'GET exams/questions': 'exams.take', 'POST exams/evaluate': 'exams.take',
    'GET attendances': 'attendance.read', 'POST attendances': 'attendance.manage',
    'POST payments/account': 'payments.account', 'GET payments/info': 'payments.account', 'POST payments/checkout': 'payments.checkout',
    'POST files': 'files.upload', 'DELETE files': 'files.delete', 'POST files/pdf': 'documents.pdf',
    'GET metrics/dashboard': 'metrics.read',
    'GET chat-conversations': 'chat.read', 'POST chat-conversations': 'chat.create', 'GET chat-conversations/contacts': 'chat.contacts',
    'GET chat-messages': 'chat.read', 'POST chat-messages': 'chat.send', 'PATCH chat-messages': 'chat.update'
};
function permissionFor(req) {
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const base = req.baseUrl.replace(/^\/api\//, '').replace(/\/$/, '');
    const suffix = req.route.path === '/' ? '' : req.route.path;
    const key = method + ' ' + base + suffix;
    if (!Object.hasOwn(policies, key)) return undefined;
    const value = policies[key];
    return typeof value === 'function' ? value(req) : value;
}
module.exports = { policies, permissionFor };
