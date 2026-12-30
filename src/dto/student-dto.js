class Payment {
    constructor({
        id,
        type,
        year,
        month,
        amount,
        date,
        url,
        source,
        extension = false
    }) {
        this.id = id;
        this.type = type;
        this.year = year;
        this.month = month;
        this.amount = amount;
        this.date = date;
        this.url = url;
        this.source = source;
        this.extension = extension === true;
    }
}
class Document {
    constructor({
        type,
        url
    }) {
        this.type = type;
        this.url = url;
    }
}
class Note {
    constructor({
        module_id,
        value,
        state,
        attempts
    }) {
        this.module_id = module_id;
        this.value = value;
        this.state = state;
        this.attempts = attempts;
    }
}
class JobDto {
    constructor({
        id,
        link,
        score,
        date
    }) {
        this.id = id;
        this.link = link;
        this.score = score;
        this.date = date;
    }
}

class StudentDto {
    constructor({
        team_id,
        school_id,
        user_id,
        course_id,
        adviser_id,
        coordinator_id,
        image,
        course_name,
        average,
        total_modules,
        total_cost,
        modules_completed,
        cost_completed,
        state,
        payments,
        documents,
        notes,
        jobs
    }) {
        this.team_id = team_id;
        this.school_id = school_id;
        this.user_id = user_id;
        this.course_id = course_id;
        this.adviser_id = adviser_id;
        this.coordinator_id = coordinator_id;
        this.image = image;
        this.course_name = course_name;
        this.average = average;
        this.total_modules = total_modules;
        this.total_cost = total_cost;
        this.modules_completed = modules_completed;
        this.cost_completed = cost_completed;
        this.state = state;
        this.payments = payments.map(
            payment => new Payment(payment)
        );
        this.documents = documents.map(
            document => new Document(document)
        );
        this.notes = notes.map(
            note => new Note(note)
        );
        this.jobs = jobs.map(
            job => new JobDto(job)
        );
    }
}

module.exports = StudentDto;