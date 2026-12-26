import {
  collection,
  addDoc,
  query,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  doc,
  updateDoc,
  increment,
  runTransaction
} from 'firebase/firestore';
import { db, auth, firestoreReadyPromise } from '../config/firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// ==========================================
// Website User / Visitor Counter
// ==========================================

const SITE_STATS_PATH = 'site_stats/visitors';
const VISITOR_ID_KEY = 'resizer_studio_visitor_id';
const VISITOR_COUNTED_KEY = 'resizer_studio_visitor_counted';
let visitorTrackingStarted = false;
const localStatsListeners = new Set<(totalUsers: number) => void>();

function notifyLocalStatsListeners(totalUsers: number) {
  localStatsListeners.forEach((cb) => {
    try {
      cb(totalUsers);
    } catch {
      // ignore listener errors
    }
  });
}

function getOrCreateVisitorId(): string {
  try {
    const existing = localStorage.getItem(VISITOR_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
  } catch {
    // localStorage restricted
  }

  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  const newId = `v_${randomPart}`.slice(0, 64);

  try {
    localStorage.setItem(VISITOR_ID_KEY, newId);
  } catch {
    // ignore storage errors
  }
  return newId;
}

export async function trackSiteVisitor(): Promise<void> {
  if (visitorTrackingStarted) return;
  visitorTrackingStarted = true;

  const visitorId = getOrCreateVisitorId();

  // Register unique visitor on the app server endpoint
  try {
    const res = await fetch('/api/visitors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId }),
    });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.totalUsers === 'number') {
        notifyLocalStatsListeners(data.totalUsers);
      }
    }
  } catch {
    // Server endpoint unavailable (e.g. static host); proceed silently
  }

  // Also sync with Firestore if provisioned and reachable
  const isFirestoreReady = await firestoreReadyPromise;
  if (!isFirestoreReady) {
    return;
  }

  try {
    if (localStorage.getItem(VISITOR_COUNTED_KEY) === '1') {
      return;
    }
  } catch {
    // continue using session-only guard
  }

  const statsRef = doc(db, 'site_stats', 'visitors');
  const visitorRef = doc(db, 'visitors', visitorId);

  try {
    await runTransaction(db, async (tx) => {
      const visitorSnap = await tx.get(visitorRef);
      const statsSnap = await tx.get(statsRef);

      if (!visitorSnap.exists()) {
        if (!statsSnap.exists()) {
          tx.set(statsRef, {
            totalUsers: 1,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(statsRef, {
            totalUsers: increment(1),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(visitorRef, {
          visitedAt: serverTimestamp(),
        });
      }
    });

    try {
      localStorage.setItem(VISITOR_COUNTED_KEY, '1');
    } catch {
      // ignore
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
      handleFirestoreError(error, OperationType.WRITE, SITE_STATS_PATH);
    }
  }
}

export function subscribeToSiteStats(
  onUpdate: (totalUsers: number) => void,
  onError?: (err: Error) => void
): () => void {
  let active = true;
  let firestoreUnsubscribe: (() => void) | null = null;

  localStatsListeners.add(onUpdate);

  const fetchServerCount = async () => {
    try {
      const res = await fetch('/api/visitors');
      if (res.ok && active) {
        const data = await res.json();
        if (typeof data?.totalUsers === 'number') {
          onUpdate(data.totalUsers);
        }
      }
    } catch {
      // ignore if endpoint unavailable
    }
  };

  fetchServerCount();
  const pollTimer = window.setInterval(fetchServerCount, 30000);

  firestoreReadyPromise.then((isReady) => {
    if (!active || !isReady) return;
    const statsRef = doc(db, 'site_stats', 'visitors');
    firestoreUnsubscribe = onSnapshot(
      statsRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (typeof data?.totalUsers === 'number' && data.totalUsers > 0) {
            onUpdate(data.totalUsers);
          }
        }
      },
      (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
          try {
            handleFirestoreError(error, OperationType.GET, SITE_STATS_PATH);
          } catch (wrappedErr) {
            if (onError && wrappedErr instanceof Error) {
              onError(wrappedErr);
            }
          }
        }
      }
    );
  });

  return () => {
    active = false;
    window.clearInterval(pollTimer);
    localStatsListeners.delete(onUpdate);
    if (firestoreUnsubscribe) {
      firestoreUnsubscribe();
    }
  };
}

// ==========================================
// Community Comments & Feedback
// ==========================================

export interface CommentItem {
  id?: string;
  authorName: string;
  authorEmail?: string;
  authorUid?: string;
  authorPhoto?: string;
  content: string;
  category: 'feedback' | 'feature_request' | 'bug_report' | 'question';
  votes: number;
  createdAt: any;
  isVerifiedUser: boolean;
}

const COMMENTS_COLLECTION = 'comments';
const LAST_SUBMIT_KEY = 'appasset_last_comment_time';
const RATE_LIMIT_SECONDS = 15; // 15s cooldown to prevent spam

// Basic sanitization against XSS
export function sanitizeInput(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
    .trim();
}

// Basic anti-spam check
export function checkIsSpam(text: string): { isSpam: boolean; reason?: string } {
  const lower = text.toLowerCase();
  const spamKeywords = [
    'casino', 'viagra', 'cryptocurrency airdrop', 'free followers',
    'telegram bot', 'whatsapp +', 'click here to win', 't.me/'
  ];

  for (const kw of spamKeywords) {
    if (lower.includes(kw)) {
      return { isSpam: true, reason: `Disallowed promotional term detected.` };
    }
  }

  // Check for repeated characters spam (e.g. "aaaaa...")
  if (/(.)\1{9,}/.test(text)) {
    return { isSpam: true, reason: 'Excessive character repetition detected.' };
  }

  return { isSpam: false };
}

export function subscribeToComments(
  onUpdate: (comments: CommentItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  let active = true;
  let unsubscribe: (() => void) | null = null;

  firestoreReadyPromise.then((isReady) => {
    if (!active) return;
    if (!isReady) {
      onUpdate([]);
      return;
    }

    try {
      const q = query(
        collection(db, COMMENTS_COLLECTION),
        orderBy('createdAt', 'desc'),
        limit(50)
      );

      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const items: CommentItem[] = snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CommentItem, 'id'>),
          }));
          onUpdate(items);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, COMMENTS_COLLECTION);
          } catch (wrappedErr) {
            if (onError && wrappedErr instanceof Error) {
              onError(wrappedErr);
            }
          }
        }
      );
    } catch (error: any) {
      console.warn('Could not initialize firestore subscription:', error);
      onUpdate([]);
    }
  });

  return () => {
    active = false;
    if (unsubscribe) {
      unsubscribe();
    }
  };
}

export async function submitComment(data: {
  content: string;
  category: 'feedback' | 'feature_request' | 'bug_report' | 'question';
  customAuthorName?: string;
}): Promise<{ success: boolean; error?: string }> {
  // Rate limiting
  let lastSubmit: string | null = null;
  try {
    lastSubmit = localStorage.getItem(LAST_SUBMIT_KEY);
  } catch {
    // ignore
  }
  const now = Date.now();
  if (lastSubmit) {
    const elapsedSec = (now - parseInt(lastSubmit, 10)) / 1000;
    if (elapsedSec < RATE_LIMIT_SECONDS) {
      const remaining = Math.ceil(RATE_LIMIT_SECONDS - elapsedSec);
      return { success: false, error: `Please wait ${remaining}s before posting another comment.` };
    }
  }

  // Length validation
  const cleanContent = sanitizeInput(data.content);
  if (!cleanContent || cleanContent.length < 3) {
    return { success: false, error: 'Comment must be at least 3 characters long.' };
  }
  if (cleanContent.length > 1000) {
    return { success: false, error: 'Comment cannot exceed 1,000 characters.' };
  }

  // Spam heuristics
  const spamCheck = checkIsSpam(cleanContent);
  if (spamCheck.isSpam) {
    return { success: false, error: spamCheck.reason || 'Content flagged as automated spam.' };
  }

  const currentUser = auth.currentUser;
  const authorName = sanitizeInput(
    (currentUser?.displayName || data.customAuthorName || 'Mobile Developer').slice(0, 100)
  ) || 'Mobile Developer';

  try {
    await addDoc(collection(db, COMMENTS_COLLECTION), {
      authorName,
      authorUid: currentUser?.uid || 'guest',
      authorPhoto: (currentUser?.photoURL || '').slice(0, 500),
      content: cleanContent,
      category: data.category,
      votes: 0,
      createdAt: serverTimestamp(),
      isVerifiedUser: !!currentUser,
    });

    try {
      localStorage.setItem(LAST_SUBMIT_KEY, now.toString());
    } catch {
      // ignore
    }
    return { success: true };
  } catch (err: any) {
    handleFirestoreError(err, OperationType.CREATE, COMMENTS_COLLECTION);
  }
}

export async function upvoteComment(commentId: string): Promise<boolean> {
  const votedKey = `appasset_voted_${commentId}`;
  try {
    if (localStorage.getItem(votedKey)) {
      return false; // already voted
    }
  } catch {
    // ignore
  }

  const commentPath = `${COMMENTS_COLLECTION}/${commentId}`;
  try {
    const commentRef = doc(db, COMMENTS_COLLECTION, commentId);
    await updateDoc(commentRef, {
      votes: increment(1),
    });
    try {
      localStorage.setItem(votedKey, '1');
    } catch {
      // ignore
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, commentPath);
  }
}

// Aliases for component convenience
export type CommunityComment = CommentItem & { upvotes?: number; authorPhotoUrl?: string };

export function fetchCommunityComments(
  onUpdate: (comments: CommunityComment[]) => void,
  onError?: (err: Error) => void
): () => void {
  return subscribeToComments((items) => {
    onUpdate(
      items.map((i) => ({
        ...i,
        upvotes: i.votes,
        authorPhotoUrl: i.authorPhoto,
      }))
    );
  }, onError);
}

export async function addCommunityComment(data: {
  authorName: string;
  authorEmail?: string;
  authorPhotoUrl?: string;
  content: string;
  category: 'suggestion' | 'feedback' | 'bug' | 'question';
}): Promise<{ success: boolean; error?: string }> {
  const catMap: Record<string, 'feedback' | 'feature_request' | 'bug_report' | 'question'> = {
    suggestion: 'feature_request',
    feedback: 'feedback',
    bug: 'bug_report',
    question: 'question',
  };

  const res = await submitComment({
    content: data.content,
    category: catMap[data.category] || 'feedback',
    customAuthorName: data.authorName,
  });

  if (!res.success) {
    throw new Error(res.error || 'Failed to submit comment');
  }
  return res;
}

export const upvoteCommunityComment = upvoteComment;
