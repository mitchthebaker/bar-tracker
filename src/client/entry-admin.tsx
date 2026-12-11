import { createRoot } from "react-dom/client";
import { AdminApp } from "./admin/app";
import { shrinkImage } from "./admin/shrink-image";
import { AdminStore } from "./admin/store";
import { ApiClient } from "./api";

const EVENT_KEY = "bar-tracker:admin-event";
const store = new AdminStore({
  api: new ApiClient(),
  confirm: (message) => window.confirm(message),
  shrinkImage: (file) => shrinkImage(file),
  savedEvent: {
    load: () => Number(localStorage.getItem(EVENT_KEY)) || null,
    save: (id) => localStorage.setItem(EVENT_KEY, String(id)),
  },
});
createRoot(document.getElementById("app")!).render(<AdminApp store={store} />);
