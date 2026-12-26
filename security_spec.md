# Security Specification & Payload-First TDD

## 1. Data Invariants
1. `/site_stats/visitors`: `totalUsers` must be a positive integer (`>= 1`). Creation must initialize `totalUsers == 1`. Updates may ONLY increment `totalUsers` by exact `+1` (`incoming().totalUsers == existing().totalUsers + 1`) and must set `updatedAt == request.time`.
2. `/visitors/{visitorId}`: `visitorId` must match `^[a-zA-Z0-9_-]+$` (`<= 128` chars). Creation requires `visitedAt == request.time` and atomic presence of `/site_stats/visitors` via `existsAfter`. Updates, deletes, and list queries are forbidden.
3. `/comments/{commentId}`: Public comments must contain NO PII (`authorEmail` excluded). `content` must be 1–1000 chars, `category` must be one of `['feedback', 'feature_request', 'bug_report', 'question']`, `createdAt == request.time`, initial `votes == 0`, and `authorUid` must match `request.auth.uid` (when signed in) or `'guest'` (when unauthenticated). Updates are restricted to `+1` vote increments or verified author/admin edits.
4. `/user_presets/{presetId}`: Strictly private to `request.auth.uid == userId` on `get`, `list`, `create`, `update`, and `delete`.

## 2. Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Counter Inflation**: `UPDATE /site_stats/visitors` with `{ totalUsers: 999999, updatedAt: serverTimestamp() }`.
2. **Counter Decrement**: `UPDATE /site_stats/visitors` with `{ totalUsers: 0, updatedAt: serverTimestamp() }`.
3. **Shadow Ghost Field on Stats**: `UPDATE /site_stats/visitors` with `{ totalUsers: 2, updatedAt: serverTimestamp(), adminOverride: true }`.
4. **Forged Timestamp on Stats**: `UPDATE /site_stats/visitors` with `{ totalUsers: 2, updatedAt: new Date(0) }`.
5. **Stats Listing Scrape**: `LIST /site_stats`.
6. **Orphaned Visitor Without Stats Update**: `CREATE /visitors/v_123456` outside a transaction when `/site_stats/visitors` does not exist.
7. **ID Poisoning on Visitor**: `CREATE /visitors/${'a'.repeat(500)}` with oversized ID.
8. **Visitors Collection Scrape**: `LIST /visitors`.
9. **Identity Spoofing on Comment**: `CREATE /comments/c1` while signed in as `uid_A` with `{ authorUid: 'uid_B', isVerifiedUser: true, ... }`.
10. **PII / Shadow Field in Comment**: `CREATE /comments/c2` with `{ authorEmail: 'leak@example.com', ... }`.
11. **Unverified Admin Email Spoof**: `DELETE /comments/c1` with `email: 'mohamedwaleed412@gmail.com'` and `email_verified: false`.
12. **Blanket Preset Read**: `LIST /user_presets` without `where('userId', '==', auth.uid)`.
