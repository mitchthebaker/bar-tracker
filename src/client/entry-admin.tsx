import { createRoot } from "react-dom/client";
import { AdminApp } from "./admin/app";
import { AdminStore } from "./admin/store";
import { ApiClient } from "./api";

const store = new AdminStore({ api: new ApiClient(), confirm: (message) => window.confirm(message) });
createRoot(document.getElementById("app")!).render(<AdminApp store={store} />);
