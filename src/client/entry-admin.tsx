import { createRoot } from "react-dom/client";
import { AdminApp } from "./admin/app";
import { shrinkImage } from "./admin/shrink-image";
import { AdminStore } from "./admin/store";
import { ApiClient } from "./api";

const store = new AdminStore({
  api: new ApiClient(),
  confirm: (message) => window.confirm(message),
  shrinkImage: (file) => shrinkImage(file),
});
createRoot(document.getElementById("app")!).render(<AdminApp store={store} />);
