import { ApiClient } from "./api";
import { CashierApp } from "./cashier";

const app = new CashierApp(document.getElementById("app")!, {
  api: new ApiClient(),
  uuid: () => crypto.randomUUID(),
  confirm: (message) => window.confirm(message),
});
void app.start();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && app.state.session) {
    app.refresh().then(() => app.render(), () => undefined);
  }
});
