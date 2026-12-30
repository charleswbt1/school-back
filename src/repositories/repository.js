const { getDb } = require('../config/firebase.js');
const admin = require('firebase-admin');

class Repository {

    getCollection(collectionName) {
        return getDb().collection(collectionName);
    }

    async getById(id, collectionName) {
        try {
            const ref = this
                .getCollection(collectionName)
                .doc(id);
            const doc = await ref.get();
            if (!doc.exists) {
                console.warn(`getById ${collectionName} ${id}: no existe`);
                return null;
            }
            return {
                ...doc.data(),
                id: doc.id
            };
        } catch (error) {
            console.error(`Error getting ${collectionName} ${id}:`, error);
            throw new Error(`Error al obtener ${collectionName} ${id}: ${error.message}`);
        }
    }

    async query(collectionName, filters = [], orderBy = null, limit = null, fields = []) {
        try {
            let ref = this.getCollection(collectionName);

            for (const [field, op, value] of filters) {
                ref = ref.where(field, op, value);
            }
            if (orderBy) {
                ref = ref.orderBy(orderBy.field, orderBy.direction || 'asc');
            }
            if (limit) {
                ref = ref.limit(limit);
            }

            if (fields.length) ref = ref.select(...fields);
            const snapshot = await ref.get();
            return snapshot.docs.map(doc => ({
                ...doc.data(),
                id: doc.id
            }));
        } catch (error) {
            console.error(`Error querying ${collectionName}:`, error);
            throw new Error(`Error al consultar ${collectionName}: ${error.message}`);
        }
    }

    // Cursor estable por ID del documento. No usa offset ni lee páginas previas.
    async queryPage(collectionName, filters, limit, after = null, fields = []) {
        let ref = this.getCollection(collectionName);
        for (const [field, op, value] of filters) ref = ref.where(field, op, value);
        ref = ref.orderBy(admin.firestore.FieldPath.documentId());
        if (after) ref = ref.startAfter(after);
        if (fields.length) ref = ref.select(...fields);
        const snapshot = await ref.limit(limit).get();
        return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
    }

    async queryInChunks(collectionName, field, values = [], filters = [], fields = []) {
        try {
            const uniqueValues = [...new Set(values)].filter(
                value => value !== null &&
                    value !== undefined &&
                    value !== ''
            );
            if (!uniqueValues.length) return [];

            const chunks = [];
            const chunkSize = 30;

            for (let i = 0; i < uniqueValues.length; i += chunkSize) {
                chunks.push(uniqueValues.slice(i, i + chunkSize));
            }

            const results = [];
            // Límite de concurrencia para no saturar Firestore ni la memoria de Cloud Run.
            for (let i = 0; i < chunks.length; i += 8) {
                const batch = await Promise.all(chunks.slice(i, i + 8).map(chunk =>
                    this.query(collectionName, [
                        [field, 'in', chunk], ...filters
                    ], null, null, fields)
                ));
                for (const rows of batch) for (const row of rows) results.push(row);
            }
            return results;
        } catch (error) {
            console.error(`Error querying chunks ${collectionName}:`, error);
            throw new Error(`Error al consultar chunks ${collectionName}: ${error.message}`);
        }
    }

    async create(data, collectionName, trace = null) {
        try {
            const prefix = collectionName
                .replace(/s$/, '')
                .substring(0, 4)
                .toUpperCase();
            const collection = this.getCollection(collectionName);
            const id = `${prefix}_${collection.doc().id}`;
            const cleanData = this.removeUndefined(data);
            const newData = {
                state: 'active',
                ...cleanData,
                id: id,
                createdAt: new Date(),
                updatedAt: new Date()
            };

            const docRef = collection.doc(id);
            await docRef.create(newData);
            const newDoc = await docRef.get();

            await this.saveAudit(trace, collectionName, 'create', newDoc.id);
            return {
                ...newDoc.data(),
                id: newDoc.id
            };
        } catch (error) {
            console.error(`Error creating ${collectionName}:`, error);
            throw new Error(`Error al crear ${collectionName}: ${error.message}`);
        }
    }

    async update(id, data, collectionName, trace = null) {
        try {
            const ref = this.getCollection(collectionName).doc(id);
            const doc = await ref.get();

            if (!doc.exists) {
                throw new Error(`${collectionName} ${id} no encontrado`);
            }

            const cleanData = this.removeUndefined(data);
            delete cleanData.id;
            delete cleanData.createdAt;
            delete cleanData.updatedAt;

            await ref.update({
                ...cleanData,
                updatedAt: new Date()
            });
            const updatedDoc = await ref.get();

            await this.saveAudit(trace, collectionName, 'update', updatedDoc.id);
            return {
                ...updatedDoc.data(),
                id: updatedDoc.id
            };
        } catch (error) {
            console.error(`Error updating ${collectionName} ${id}:`, error);
            throw new Error(`Error al actualizar ${collectionName} ${id}: ${error.message}`);
        }
    }

    // Mutación atómica de los datos internos de seguridad del usuario.
    // El callback es síncrono y sin efectos secundarios (Firestore puede reintentar).
    async mutateUserSecurity(id, transform, trace = null) {
        const ref = this.getCollection('users').doc(id);
        const outcome = await getDb().runTransaction(async tx => {
            const snapshot = await tx.get(ref);
            const user = snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : null;
            const { patch, result } = transform(user);
            if (patch) {
                const allowed = new Set(['active_sessions', 'login_guard', 'auth_version', 'password', 'updatedAt']);
                if (Object.keys(patch).some(key => !allowed.has(key))) throw new Error('Campo interno no autorizado');
                if (!user) throw new Error('Usuario no encontrado');
                tx.update(ref, patch);
            }
            return { result, changed: !!patch };
        });
        if (outcome.changed && trace) await this.saveAudit(trace, 'users', 'update', id);
        return outcome.result;
    }

    async delete(id, collectionName, trace = null) {
        try {
            const ref = this
                .getCollection(collectionName)
                .doc(id);
            const doc = await ref.get();
            if (!doc.exists) {
                throw new Error(`${collectionName} ${id} no encontrado`);
            }
            await ref.delete();
            this.saveAudit(trace, collectionName, 'delete', id);
            return {
                message: 'Eliminado exitosamente'
            };
        } catch (error) {
            console.error(`Error deleting ${collectionName} ${id}:`, error);
            throw new Error(`Error al eliminar ${collectionName} ${id}: ${error.message}`);
        }
    }

    async softDelete(id, collectionName, trace = null) {
        try {
            const ref = this.getCollection(collectionName).doc(id);
            const doc = await ref.get();

            if (!doc.exists) {
                throw new Error(`${collectionName} ${id} no encontrado`);
            }

            await ref.update({
                state: 'inactive',
                updatedAt: new Date()
            });

            await this.saveAudit(trace, collectionName, 'softDelete', id);
            return {
                message: 'Eliminado exitosamente'
            };
        } catch (error) {
            console.error(`Error soft deleting ${collectionName} ${id}:`, error);
            throw new Error(`Error al eliminar ${collectionName} ${id}: ${error.message}`);
        }
    }

    async validUnique(key, value, collectionName = 'users', filters = []) {
        try {
            let ref = this.getCollection(collectionName).where(key, '==', value);

            for (const [field, op, value] of filters) {
                ref = ref.where(field, op, value);
            }

            const snapshot = await ref.limit(1).get();

            return {
                item: key,
                valid: snapshot.empty,
                message: snapshot.empty
                    ? `${key} está disponible`
                    : `${key} ya está en uso`
            };
        } catch (error) {
            console.error(`Error validating unique ${key}:`, error);
            throw new Error(`Error al validar ${key}: ${error.message}`);
        }
    }

    removeUndefined(obj) {
        try {
            if (typeof obj === 'string') {
                return obj.trim();
            }

            if (Array.isArray(obj)) {
                return obj
                    .filter(item => item !== undefined)
                    .map(item => this.removeUndefined(item));
            }

            if (
                obj instanceof Date ||
                obj instanceof admin.firestore.Timestamp ||
                obj instanceof admin.firestore.GeoPoint ||
                obj instanceof admin.firestore.DocumentReference
            ) {
                return obj;
            }

            if (obj && typeof obj === 'object') {
                return Object.fromEntries(
                    Object.entries(obj)
                        .filter(([, value]) => value !== undefined)
                        .map(([key, value]) => [
                            key,
                            this.removeUndefined(value)
                        ])
                );
            }

            return obj;
        } catch (error) {
            console.error('Error removing undefined values:', error);
            throw new Error(`Error al eliminar valores indefinidos: ${error.message}`);
        }
    }

    formatDates(data) {
        try {
            if (data === null || data === undefined) {
                return data;
            }

            if (data instanceof Date) {
                return data.toISOString();
            }

            if (typeof data.toDate === 'function') {
                return data.toDate().toISOString();
            }

            if (Array.isArray(data)) {
                return data.map(item => this.formatDates(item));
            }

            if (typeof data === 'object') {
                return Object.fromEntries(
                    Object.entries(data).map(([key, value]) => [
                        key,
                        this.formatDates(value)
                    ])
                );
            }

            return data;
        } catch (error) {
            console.error('Error formatting dates:', error);
            throw new Error(`Error al formatear fechas: ${error.message}`);
        }
    }

    async saveAudit(trace, repositoryName, event, registerId) {
        try {
            if (!trace) { return; }
            const data = {
                id: `AUD_${Date.now()}`,
                team_id: trace.user.team_id,
                user_id: trace.user.id,
                event: event,
                table_name: repositoryName,
                register_id: registerId,
                description: trace.description || '',
                createdAt: new Date(),
                updatedAt: new Date()
            };
            const ref = this.getCollection('audits').doc(data.id);
            await ref.set(data);
        } catch (error) {
            console.error('Repository saving audit', error);
        }
    }
}

module.exports = new Repository();