import { createRoot } from "react-dom/client";
import { ApiClient } from "./api";
import { CashierApp } from "./cashier/app";
import { CashierStore } from "./cashier/store";

const store = new CashierStore({
  api: new ApiClient(),
  uuid: () => crypto.randomUUID(),
  confirm: (message) => window.confirm(message),
});
createRoot(document.getElementById("app")!).render(<CashierApp store={store} />);
