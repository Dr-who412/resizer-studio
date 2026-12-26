import fs from 'fs';
import path from 'path';

const STATS_FILE = path.join(process.cwd(), '.visitor-stats.json');
const MAX_STORED_IDS = 10000;

interface StoredStats {
  totalUsers: number;
  visitorIds: string[];
}

let cachedStats: StoredStats | null = null;

function loadStats(): StoredStats {
  if (cachedStats) return cachedStats;
  try {
    if (fs.existsSync(STATS_FILE)) {
      const raw = fs.readFileSync(STATS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.totalUsers === 'number' &&
        Array.isArray(parsed.visitorIds)
      ) {
        cachedStats = {
          totalUsers: parsed.totalUsers,
          visitorIds: parsed.visitorIds.filter((id: unknown) => typeof id === 'string'),
        };
        return cachedStats;
      }
    }
  } catch {
    // Fallback to fresh stats if file unreadable
  }

  cachedStats = { totalUsers: 0, visitorIds: [] };
  return cachedStats;
}

function saveStats(stats: StoredStats): void {
  try {
    fs.writeFileSync(STATS_FILE, JSON.stringify(stats), 'utf-8');
  } catch {
    // Ignore write errors in read-only environments; in-memory cache still works
  }
}

export function getVisitorStats(): { totalUsers: number } {
  const stats = loadStats();
  return { totalUsers: stats.totalUsers };
}

export function registerVisitor(visitorId: unknown): { totalUsers: number } {
  const stats = loadStats();

  if (typeof visitorId === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(visitorId)) {
    if (!stats.visitorIds.includes(visitorId)) {
      stats.totalUsers += 1;
      stats.visitorIds.push(visitorId);
      if (stats.visitorIds.length > MAX_STORED_IDS) {
        stats.visitorIds = stats.visitorIds.slice(-MAX_STORED_IDS);
      }
      saveStats(stats);
    }
  }

  return { totalUsers: stats.totalUsers };
}
