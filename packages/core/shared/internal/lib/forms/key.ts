import { z } from 'zod'

export const keySchema = z
    .string()
    .regex(
        /^[a-z][a-z0-9_]{0,39}$/,
        'Use 1 to 40 lowercase letters, digits or _, starting with a letter'
    )
