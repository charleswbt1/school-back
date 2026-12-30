class ChatParticipantDto {
    constructor({
        id,
        name,
        role,
        image = null
    }) {
        this.id = id;
        this.name = name;
        this.role = role;
        this.image = image;
    }
}
class ChatConversationDto {
    constructor({
        id,
        team_id,
        name = '',
        type = 'direct',
        course = null,
        participant_ids = [],
        participants = [],
        last_message = null,
        unread_count = {}
    }) {
        this.id = id || `CONV_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.team_id = team_id;
        this.name = name;
        this.type = type;
        this.course = course;
        this.participant_ids = [...new Set(participant_ids)];
        this.participants = participants.map(participant => new ChatParticipantDto(participant));
        this.last_message = last_message;
        this.unread_count = unread_count;
    }
}

module.exports = ChatConversationDto;