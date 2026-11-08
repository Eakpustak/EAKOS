/** @type {import('next').NextConfig} */
// bodySizeLimit: the document register accepts files up to 5 MB, and server actions default to 1 MB.
// instrumentationHook: lets instrumentation.ts start the notification email worker (Next 14.2 needs the flag).
export default { poweredByHeader: false, reactStrictMode: true, experimental: { instrumentationHook: true, serverActions: { bodySizeLimit: "6mb" } } };
