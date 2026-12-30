class RoleDto {
    constructor({ name, description = '', scope = 'team', permissions = [], manageable_roles = [], state = 'active' }) {
        this.name = name;
        this.description = description;
        this.scope = scope;
        this.permissions = permissions;
        this.manageable_roles = manageable_roles;
        this.state = state;
    }
}
module.exports = RoleDto;
