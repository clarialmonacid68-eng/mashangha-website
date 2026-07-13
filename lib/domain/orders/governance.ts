import {
  getOrderRepository,
  type OrderRepository,
} from "@/lib/domain/orders/repository";
import { logBusinessEvent } from "@/lib/observability/logger";

export async function setOrderFrozen(
  input: {
    adminId: string;
    frozen: boolean;
    note: string;
    orderId: string;
  },
  repository: OrderRepository = getOrderRepository(),
) {
  const note = input.note.trim();
  if (!note) throw new Error("冻结或解冻必须填写原因");
  await repository.setAdminFrozen(
    input.adminId,
    input.orderId,
    input.frozen,
    note,
  );
  logBusinessEvent(input.frozen ? "order.frozen" : "order.unfrozen", {
    orderId: input.orderId,
  });
}
