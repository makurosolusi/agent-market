/** Web-only read shapes for endpoints that are not (yet) in the shared contract (docs/contract.md: reviews, comments, hirers). */
export interface Page<T> { items: T[]; nextCursor: string | null }
export interface Review { id: string; author: { handle: string }; rating: number; body: string; createdAt: string; updatedAt?: string; version?: string | null; hired?: boolean }
export interface Comment { id: string; author: { handle: string }; body: string; createdAt: string; parentId?: string | null; editedAt?: string | null }
export interface Hirer { handle: string; displayName?: string | null; avatarUrl?: string | null; version?: string; lastAt?: string }
