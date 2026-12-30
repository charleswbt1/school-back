class AttendanceDto {
    constructor({
        id,
        team_id,
        course_id,
        date,
        user_id,
        status
    }) {
        this.id = id || `ATTE_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.team_id = team_id;
        this.course_id = course_id;
        this.date = date;
        this.user_id = user_id;
        this.status = status;
    }
}

module.exports = AttendanceDto;