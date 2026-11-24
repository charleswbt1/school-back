class ChatConversationDto {
    constructor({
        id,
        name,
        type,
        participant_ids = [],
        last_message = null,
        unread_count = {}
    }) {
        this.id = id || `CONV_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.name = name;
        this.type = type;
        this.participant_ids = participant_ids;
        this.last_message = last_message;
        this.unread_count = unread_count;
    }
}

module.exports = ChatConversationDto;