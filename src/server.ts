import { app } from "./app";
import { config } from "./config";
import { migrate } from "./db";

migrate()
  .then(() => app.listen(config.port, () => console.log(`Listening on :${config.port}, docs at /docs`)))
  .catch((e) => { console.error(e); process.exit(1); });
