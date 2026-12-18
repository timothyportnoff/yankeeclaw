import { defineConfig, devices } from '@playwright/test';

const PORT = 4195;
const DB = process.env.DATABASE_URL_TEST ?? 'postgres://postgres:yankeeclaw_test@127.0.0.1:55432/yankeeclaw_test';

/** Runs the production build against the disposable test database (scripts/test-db.sh). */
export default defineConfig({
	testDir: 'e2e',
	timeout: 60_000,
	fullyParallel: false,
	workers: 1,
	reporter: [['list']],
	use: { baseURL: `http://localhost:${PORT}`, ...devices['Pixel 7'], trace: 'retain-on-failure' },
	webServer: {
		command: `RATE_LIMIT_API=100000 RATE_LIMIT_PAGES=100000 DATABASE_URL='${DB}' ORIGIN=http://localhost:${PORT} PORT=${PORT} node build`,
		port: PORT,
		reuseExistingServer: false,
		timeout: 30_000
	}
});
