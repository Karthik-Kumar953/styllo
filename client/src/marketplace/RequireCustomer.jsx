import RequireRole from "../platform/RequireRole.jsx";

/** Reservation pages need a signed-in shopper. Merchants see an explanation. */
export function RequireCustomer({ children }) {
  return <RequireRole roles={["customer"]}>{children}</RequireRole>;
}
