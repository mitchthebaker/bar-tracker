import { AdminApp } from "./admin";
import { ApiClient } from "./api";

void new AdminApp(document.getElementById("app")!, {
  api: new ApiClient(),
  confirm: (message) => window.confirm(message),
}).start();
