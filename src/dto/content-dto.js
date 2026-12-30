class Topic {
    constructor({
        id,
        name,
        description
    }) {
        this.id = id || `TOP_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.name = name;
        this.description = description;
    }
}

class Module {
    constructor({
        id,
        name,
        description,
        qualification,
        available,
        topics = []
    }) {
        this.id = id || `MOD_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.name = name;
        this.description = description;
        this.qualification = qualification;
        this.available = available;
        this.topics = topics.map(
            topic => new Topic(topic)
        );
    }
}

class ContentDto {
    constructor({
        team_id,
        coordinator_id,
        name,
        description,
        state,
        modules = []
    }) {
        this.team_id = team_id;
        this.coordinator_id = coordinator_id;
        this.name = name;
        this.description = description;
        this.state = state;
        this.modules = modules.map(
            module => new Module(module)
        );
    }
}

module.exports = ContentDto;