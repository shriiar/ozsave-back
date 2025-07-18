import { Injectable } from '@nestjs/common';

@Injectable()
export class CommonService {

    constructor() { }

    // first argument is the DTO and second one is the database item
    buildUpdateFields<T extends Record<string, any>>(dto: Partial<T>, dbItem: T): Partial<T> {
        const updateFields: Partial<T> = {}

        for (const key in dto) {
            if (dto.hasOwnProperty(key)) {
                if (dto[key] !== undefined && dto[key] !== dbItem[key]) {
                    updateFields[key] = dto[key]
                }
            }
        }

        return Object.keys(updateFields).length > 0 ? updateFields : null
    }
}
