// Git hooks are a local-development tool. CI and production installs (GitHub Actions, Vercel)
// omit or never need husky, so skip there instead of failing `npm install` with "husky: not found".
// CI is checked for any non-empty value because providers set different values ("true", "1").
if (process.env.NODE_ENV === 'production' || process.env.CI) {
  process.exit(0);
}

const { default: husky } = await import('husky');
const message = husky();
if (message) {
  console.log(message);
}
