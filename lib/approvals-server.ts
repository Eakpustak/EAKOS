import { requestsToDecideWhere } from "./approval-requests";
import { db } from "./db";
import { requestCache } from "./request-cache";
import { approvalQueues, leaveExtensionReviewWhere, leaveReviewWhere, type DashboardViewer, type Queue } from "./dashboard";
import { expenseWhere } from "./expenses";
import { purchaseWhere } from "./purchases";

/**
 * How many items wait in each of the viewer's decision queues, in `approvalQueues` order. Each count uses the SAME filter as the
 * module's own list tab, so a number never disagrees with the list it links to. Cached per request: the Shell (sidebar badge),
 * Home and /approvals all ask, and the queries run once.
 */
export const loadQueueCounts = requestCache(async (viewer: DashboardViewer): Promise<{ queues: Queue[]; counts: number[] }> => {
  const queues = approvalQueues(viewer);
  const counts = await Promise.all(queues.map((q) => {
    switch (q.key) {
      case "leave": return db.leaveRequest.count({ where: leaveReviewWhere(viewer) });
      case "leave-extension": return db.leaveChange.count({ where: leaveExtensionReviewWhere(viewer) });
      case "expense-approve": return db.expense.count({ where: expenseWhere(viewer, "review") });
      case "expense-pay": return db.expense.count({ where: expenseWhere(viewer, "pay") });
      case "purchase-approve": return db.purchaseRequest.count({ where: purchaseWhere(viewer, "review") });
      case "request": return db.approvalRequest.count({ where: requestsToDecideWhere(viewer) });
      default: return db.purchaseRequest.count({ where: purchaseWhere(viewer, "order") });
    }
  }));
  return { queues, counts };
});
