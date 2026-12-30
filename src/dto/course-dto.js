class CourseDto {
    constructor({
        team_id,
        name,
        description,
        type,
        coordinator_id,
        squad_id,
        content_id,
        adviser_id,
        teacher_id,
        image,
        cost_inscription,
        offer_cost_inscription,
        cost_quota,
        offer_cost_quota,
        cost_reinscription,
        offer_cost_reinscription,
        cost_title,
        offer_cost_title,
        cost_title_two,
        offer_cost_title_two,
        number_quota,
        rvoe,
        date_init,
        date_end,
        month,
        year,
        state,
        call_link,
        class_link,
        hours_week,
        model
    }) {
        this.team_id = team_id;
        this.name = name;
        this.description = description;
        this.type = type;
        this.coordinator_id = coordinator_id;
        this.squad_id = squad_id;
        this.content_id = content_id;
        this.adviser_id = adviser_id;
        this.teacher_id = teacher_id;
        this.image = image;
        this.cost_inscription = cost_inscription;
        this.offer_cost_inscription = offer_cost_inscription;
        this.cost_quota = cost_quota;
        this.offer_cost_quota = offer_cost_quota;
        this.cost_reinscription = cost_reinscription;
        this.offer_cost_reinscription = offer_cost_reinscription;
        this.cost_title = cost_title;
        this.offer_cost_title = offer_cost_title;
        this.cost_title_two = cost_title_two;
        this.offer_cost_title_two = offer_cost_title_two;
        this.number_quota = number_quota;
        this.rvoe = rvoe;
        this.date_init = date_init;
        this.date_end = date_end;
        this.month = month;
        this.year = year;
        this.state = state;
        this.call_link = call_link;
        this.class_link = class_link;
        this.hours_week = hours_week;
        this.model = model;
    }
}

module.exports = CourseDto;
