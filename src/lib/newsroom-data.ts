import { getSupabase } from '@/lib/supabase';

const MAX_CONTENT_CHARS = 600_000;
const MAX_LIST_BYTES = 1_500_000;
const MAX_TITLE_CHARS = 500;
const MAX_EXCERPT_CHARS = 600;

function stripDataUris(input: string): string {
  if (!input) return input;
  return input.replace(/data:[^\s"')<>]+/gi, '');
}

function stripBase64Images(markdown: string): string {
  if (!markdown) return markdown;
  let out = markdown;
  out = out.replace(
    /!\[([^\]]*)\]\(\s*data:[^)\s]+\s*(?:"[^"]*")?\s*\)/gi,
    (_match, alt: string) => (alt ? `*[image omitted: ${alt}]*` : ''),
  );
  out = out.replace(
    /<img\b[^>]*\bsrc\s*=\s*(?:"data:[^"]*"|'data:[^']*')[^>]*>/gi,
    '',
  );
  return stripDataUris(out);
}

/** CMS copy must not imply OMG holds GDP or ISO certification. Matches scripts/verify-build.mjs. */
function scrubCertificationClaims(input: string): string {
  return input
    .replace(/\bour GDP warehousing\b/gi, 'partner GDP warehousing')
    .replace(/\bour ISO-certified lab\b/gi, 'a partner ISO-certified lab')
    .replace(/\bGDP-certified handling\b/gi, 'partner GDP handling')
    .replace(/\bGDP Certified\b/gi, 'partner GDP')
    .replace(/\bpharmaceutical-grade logistics\b/gi, 'specialized logistics');
}

// ponytail: build fails if this drifts from the verify-build forbidden-claim list
if (scrubCertificationClaims('Our GDP warehousing') !== 'partner GDP warehousing') {
  throw new Error('certification scrub drifted from verify-build.mjs');
}

function sanitizeArticleContent(content: string | null | undefined, slug: string): string | null {
  if (content == null) return null;
  let next = scrubCertificationClaims(stripBase64Images(content));
  if (next.length > MAX_CONTENT_CHARS) {
    next = `${next.slice(0, MAX_CONTENT_CHARS)}\n\n*[content truncated]*`;
  }
  return next;
}

function sanitizeText(value: string | null | undefined, maxLen: number): string {
  if (value == null) return '';
  const cleaned = scrubCertificationClaims(stripDataUris(value).trim());
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function sanitizeImageUrl(url: string | null | undefined, slug: string): string | null {
  if (!url) return null;
  const t = url.trim();
  if (!t || /^data:/i.test(t) || t.length > 2048) return null;
  return t;
}

export const NEWSROOM_PAGE_SIZE = 12;

export type NewsroomListArticle = {
  slug: string;
  title: string;
  excerpt: string;
  date: string;
  imageUrl?: string;
};

export function mapNewsroomListArticles(rows: NewsListRow[]): NewsroomListArticle[] {
  return rows.map((item) => ({
    slug: item.slug,
    title: item.title,
    excerpt: item.excerpt,
    date: item.published_at || '',
    imageUrl: item.image_url || undefined,
  }));
}

export function newsroomListTotalPages(articleCount: number): number {
  return Math.max(1, Math.ceil(articleCount / NEWSROOM_PAGE_SIZE));
}

/** Page 1 is /newsroom; page 2+ is /newsroom/page/N */
export function newsroomListPagePath(page: number): string {
  return page <= 1 ? '/newsroom' : `/newsroom/page/${page}`;
}

const ARTICLE_COLUMNS =
  'id, slug, title, excerpt, content, image_url, is_published, is_pinned, published_at, updated_at';

export type NewsArticleRow = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string | null;
  image_url: string | null;
  is_published: boolean;
  is_pinned: boolean;
  published_at: string | null;
  updated_at: string | null;
};

export type NewsListRow = {
  slug: string;
  title: string;
  excerpt: string;
  image_url: string | null;
  is_pinned: boolean;
  published_at: string | null;
};

type RawListRow = {
  slug: string;
  title: string | null;
  excerpt: string | null;
  image_url: string | null;
  is_pinned: boolean | null;
  published_at: string | null;
};

function sanitizeListRow(raw: RawListRow): NewsListRow {
  return {
    slug: raw.slug,
    title: sanitizeText(raw.title, MAX_TITLE_CHARS),
    excerpt: sanitizeText(raw.excerpt, MAX_EXCERPT_CHARS),
    image_url: sanitizeImageUrl(raw.image_url, raw.slug),
    is_pinned: Boolean(raw.is_pinned),
    published_at: raw.published_at,
  };
}

function capListByByteSize(rows: NewsListRow[]): NewsListRow[] {
  const capped: NewsListRow[] = [];
  let total = 0;
  for (const row of rows) {
    const size = JSON.stringify(row).length;
    if (total + size > MAX_LIST_BYTES) break;
    total += size;
    capped.push(row);
  }
  return capped;
}

/** ponytail: drop duplicate CMS slugs with millisecond suffix until Supabase 301 is set */
function isTimestampSlug(slug: string): boolean {
  return /-\d{13}$/.test(slug);
}

let articlesListMemo: Promise<NewsListRow[]> | null = null;
let resourcesListMemo: Promise<Awaited<ReturnType<typeof fetchPublishedResources>>> | null = null;

export async function getPublishedArticlesList(): Promise<NewsListRow[]> {
  if (!articlesListMemo) articlesListMemo = fetchPublishedArticlesList();
  return articlesListMemo;
}

async function fetchPublishedArticlesList(): Promise<NewsListRow[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('news_articles')
    .select('slug, title, excerpt, image_url, is_pinned, published_at')
    .eq('is_published', true)
    .order('is_pinned', { ascending: false })
    .order('published_at', { ascending: false })
    .limit(100);
  if (error) return [];
  return capListByByteSize(
    ((data ?? []) as RawListRow[]).map(sanitizeListRow).filter((r) => !isTimestampSlug(r.slug)),
  );
}

export async function getArticleBySlug(slug: string): Promise<NewsArticleRow | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('news_articles')
    .select(ARTICLE_COLUMNS)
    .eq('slug', slug)
    .eq('is_published', true)
    .single();
  if (error || !data) return null;
  const row = data as NewsArticleRow;
  return {
    ...row,
    title: sanitizeText(row.title, MAX_TITLE_CHARS),
    excerpt: sanitizeText(row.excerpt, MAX_EXCERPT_CHARS),
    content: sanitizeArticleContent(row.content, slug),
    image_url: sanitizeImageUrl(row.image_url, slug),
  };
}

export async function getPublishedResources() {
  if (!resourcesListMemo) resourcesListMemo = fetchPublishedResources();
  return resourcesListMemo;
}

async function fetchPublishedResources() {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('resources')
    .select('slug, title, excerpt, tags, image_url, content, file_url, published_at, updated_at')
    .eq('is_published', true)
    .order('published_at', { ascending: false });
  if (error) return [];
  return (data ?? []).map((row) => ({
    ...row,
    title: sanitizeText(row.title, MAX_TITLE_CHARS),
    excerpt: sanitizeText(row.excerpt, MAX_EXCERPT_CHARS),
    content: sanitizeArticleContent(row.content, row.slug) ?? '',
  }));
}

export async function getResourceBySlug(slug: string) {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('resources')
    .select('*')
    .eq('slug', slug)
    .eq('is_published', true)
    .single();
  if (error || !data) return null;
  return {
    ...data,
    title: sanitizeText(data.title, MAX_TITLE_CHARS),
    excerpt: sanitizeText(data.excerpt, MAX_EXCERPT_CHARS),
    content: sanitizeArticleContent(data.content, slug) ?? '',
  };
}
