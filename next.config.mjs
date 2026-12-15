// DEMO_EXPORT=1 builds the static demo (the whole clinic runs in the browser).
// Without it, the app also serves /api routes backed by Postgres (route.server.ts files).
const demo = process.env.DEMO_EXPORT === "1";
/** @type {import('next').NextConfig} */
export default {
  output: demo ? "export" : undefined,
  basePath: demo ? "/closed-loop-clinic" : "",
  trailingSlash: true,
  images: { unoptimized: true },
};
