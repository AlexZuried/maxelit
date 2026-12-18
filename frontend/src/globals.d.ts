/* Global environment for the classic-script frontend (no ES modules).
   Every frontend module attaches to the shared `window.MX` namespace and the
   pages load them in dependency order via <script defer> tags; esbuild
   transpiles each file 1:1 into frontend/dist/<name>.js (npm run build).
   The Telegram Mini App globals only exist inside Telegram clients. */
declare const MX: any;
declare const MX_TURSO_CONFIG: any;
declare const Telegram: any;

interface Window {
  MX: any;
  MX_TURSO_CONFIG?: any;
  Telegram?: any;
}
