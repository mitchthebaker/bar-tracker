// Vite's `?raw` imports (used to read seeds/menu.sql in tests).
declare module "*.sql?raw" {
  const sql: string;
  export default sql;
}
