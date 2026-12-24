/**
 * The most published and shipped reports that a delete with no new owner moves when their definitions have no size, and
 * the most bytes of their definitions when the reports cost nothing. The two costs add: see `isTooMuchToMove`. All offboard
 * hooks have 5 s together, and a server can be slow. The bytes are an interim for G118: each move costs the whole row.
 */
const MOST_MOVED = { count: 3_000, size: 3 * 1024 * 1024 }

export const isTooMuchToMove = ({ count, size }: { count: number; size: number }) =>
    count / MOST_MOVED.count + size / MOST_MOVED.size > 1
