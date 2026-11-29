import { db } from "./db";
import { requestCache } from "./request-cache";

/** Unread notifications for a user, read once per request: the Shell's bell and the home page tile share it. */
export const unreadCount = requestCache((userId: string) => db.notification.count({ where: { userId, readAt: null } }));
