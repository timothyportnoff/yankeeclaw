import type { Session } from '#lib/server/auth/session.js';

declare global {
	namespace App {
		interface Error {
			message: string;
			id?: string;
		}
		interface Locals {
			session: Session | null;
			authVia: 'cookie' | 'bearer' | 'none';
		}
	}
}

export {};
